// Accounts (Firebase Auth, email + password) and cloud data (Firestore).
// Firebase is loaded from Google's CDN only when needed, so the game itself still works offline or if the CDN is blocked.
// No Analytics: only the app, auth and Firestore Lite modules are loaded.
//
// Firestore layout (see firestore.rules):
//   users/{uid}        { records, updatedAt }                     private to that user
//   leaderboard/{uid}  { name, stars, levels, tiles, updatedAt }  readable by anyone, written only by its owner
//   users/{uid}/sudokuSaves/{difficulty}   in-progress Sudoku game                  private
//   users/{uid}/sudokuDone/{puzzleId}      best run per solved puzzle               private
//   sudokuLeaderboard/{difficulty}/entries/{uid}  fastest clean solve, with name   readable by anyone
//   users/{uid}/puzzleSaves/{levelId}      in-progress Crowns / Sun & Moon / Path / Nonogram level    private
//   users/{uid}/puzzleDone/{levelId}       best run per solved level                       private
//   puzzleLeaderboard/{game-difficulty}/entries/{uid}  fastest clean solve (0 hints)       readable by anyone
// The iOS app has no accounts; it only reads sudokuLeaderboard and puzzleLeaderboard (public) to show the same boards.

const SDK = "https://www.gstatic.com/firebasejs/13.5.0/";

// A Firebase web config is a public identifier, not a secret: access is controlled by firestore.rules.
const firebaseConfig = {
  apiKey: "AIzaSyDtzf5KAUyzcE1bmZoiqk--s6V7vq66kz0",
  authDomain: "rollpaint.firebaseapp.com",
  projectId: "rollpaint",
  storageBucket: "rollpaint.firebasestorage.app",
  messagingSenderId: "794160325088",
  appId: "1:794160325088:web:8dcca47edc5bd41e604b85",
};

let loading = null;
function load() {
  loading ??= (async () => {
    const [appMod, A, F] = await Promise.all([
      import(SDK + "firebase-app.js"),
      import(SDK + "firebase-auth.js"),
      import(SDK + "firebase-firestore-lite.js"),
    ]);
    const app = appMod.initializeApp(firebaseConfig);
    return { auth: A.getAuth(app), db: F.getFirestore(app), A, F };
  })();
  loading.catch(() => { loading = null; }); // allow a retry after a network failure
  return loading;
}

/** Calls back with the signed-in user (or null) now and whenever it changes. */
export async function watchUser(callback) {
  const { auth, A } = await load();
  A.onAuthStateChanged(auth, callback);
}

export async function signUp(email, password, name) {
  const { auth, A } = await load();
  const { user } = await A.createUserWithEmailAndPassword(auth, email, password);
  await A.updateProfile(user, { displayName: name });
  return user;
}

export async function signIn(email, password) {
  const { auth, A } = await load();
  return (await A.signInWithEmailAndPassword(auth, email, password)).user;
}

export async function signOut() {
  const { auth, A } = await load();
  await A.signOut(auth);
}

export async function resetPassword(email) {
  const { auth, A } = await load();
  await A.sendPasswordResetEmail(auth, email);
}

export async function setName(user, name) {
  const { A } = await load();
  await A.updateProfile(user, { displayName: name });
}

/** The account's saved progress, or null if it has none yet. */
export async function pullProgress(uid) {
  const { db, F } = await load();
  const snap = await F.getDoc(F.doc(db, "users", uid));
  return snap.exists() ? { records: snap.data().records ?? {} } : null;
}

/** Saves progress and the public leaderboard entry together (the entry only once a level is finished). */
export async function pushProgress(uid, progress, name, stats) {
  const { db, F } = await load();
  const batch = F.writeBatch(db);
  batch.set(F.doc(db, "users", uid), { records: progress.records, updatedAt: F.serverTimestamp() });
  if (stats.levels > 0 && name) {
    batch.set(F.doc(db, "leaderboard", uid), { name, ...stats, updatedAt: F.serverTimestamp() });
  }
  await batch.commit();
}

export async function fetchLeaderboard(max = 100) {
  const { db, F } = await load();
  const q = F.query(F.collection(db, "leaderboard"), F.orderBy("stars", "desc"), F.limit(max));
  const snap = await F.getDocs(q);
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
}

/** Deletes the leaderboard entry, saved progress and the account itself. Needs the password again. */
export async function deleteAccount(user, password) {
  const { db, A, F } = await load();
  await A.reauthenticateWithCredential(user, A.EmailAuthProvider.credential(user.email, password));
  const batch = F.writeBatch(db);
  batch.delete(F.doc(db, "leaderboard", user.uid));
  batch.delete(F.doc(db, "users", user.uid));
  for (const sub of ["sudokuSaves", "sudokuDone"]) {
    const snap = await F.getDocs(F.collection(db, "users", user.uid, sub));
    for (const d of snap.docs) batch.delete(d.ref);
  }
  for (const d of SUDOKU_DIFFICULTIES) batch.delete(F.doc(db, "sudokuLeaderboard", d, "entries", user.uid));
  const more = [];
  for (const sub of ["puzzleSaves", "puzzleDone"]) {
    const snap = await F.getDocs(F.collection(db, "users", user.uid, sub));
    for (const d of snap.docs) more.push(d.ref);
  }
  for (const b of LOGIC_BOARDS) more.push(F.doc(db, "puzzleLeaderboard", b, "entries", user.uid));
  for (let k = 0; k < more.length; k += 400) {            // a batch holds at most 500 writes
    const extra = F.writeBatch(db);
    for (const ref of more.slice(k, k + 400)) extra.delete(ref);
    await extra.commit();
  }
  await batch.commit();
  await A.deleteUser(user);
}

// ---------- Sudoku ----------

const SUDOKU_DIFFICULTIES = ["easy", "medium", "hard", "expert"];

/**
 * Everything the account has saved for Sudoku:
 * { saves: { [difficulty]: save + savedAt }, stats: { done, bestClean } }. savedAt is in ms (server time).
 */
export async function pullSudoku(uid) {
  const { db, F } = await load();
  const [saves, done, ...entries] = await Promise.all([
    F.getDocs(F.collection(db, "users", uid, "sudokuSaves")),
    F.getDocs(F.collection(db, "users", uid, "sudokuDone")),
    ...SUDOKU_DIFFICULTIES.map((d) => F.getDoc(F.doc(db, "sudokuLeaderboard", d, "entries", uid))),
  ]);
  const out = { saves: {}, stats: { done: {}, bestClean: {} } };
  for (const d of saves.docs) {
    const { updatedAt, ...save } = d.data();
    out.saves[d.id] = { ...save, savedAt: updatedAt?.toMillis?.() ?? 0 };
  }
  for (const d of done.docs) {
    const { updatedAt, ...rec } = d.data();
    out.stats.done[d.id] = rec;
  }
  entries.forEach((snap, k) => {
    if (!snap.exists()) return;
    const e = snap.data();
    out.stats.bestClean[SUDOKU_DIFFICULTIES[k]] = { bestSeconds: e.bestSeconds, mistakes: e.mistakes, hints: 0, puzzleId: e.puzzleId, name: e.name };
  });
  return out;
}

/** Saves (or, with save = null, deletes) the in-progress game for one difficulty. */
export async function pushSudokuSave(uid, difficulty, save) {
  const { db, F } = await load();
  const ref = F.doc(db, "users", uid, "sudokuSaves", difficulty);
  if (!save) return F.deleteDoc(ref);
  const { puzzleId, values, notes, mistakes, hints, seconds, unranked } = save;
  await F.setDoc(ref, { puzzleId, values, notes, mistakes, hints, seconds, unranked, updatedAt: F.serverTimestamp() });
}

/**
 * Writes solved-puzzle records ({ [puzzleId]: record }) and best clean times ({ [difficulty]: entry }) in one batch.
 * Leaderboard entries need a name; without one they are skipped.
 */
export async function pushSudokuStats(uid, done, bestClean, name) {
  const { db, F } = await load();
  const writes = [];
  for (const [id, r] of Object.entries(done)) {
    writes.push([F.doc(db, "users", uid, "sudokuDone", id), {
      difficulty: r.difficulty, bestSeconds: r.bestSeconds, mistakes: r.mistakes, hints: r.hints,
      solvedAt: Math.floor(r.solvedAt ?? Date.now()), updatedAt: F.serverTimestamp(),
    }]);
  }
  if (name) {
    for (const [d, e] of Object.entries(bestClean)) {
      writes.push([F.doc(db, "sudokuLeaderboard", d, "entries", uid), {
        name, bestSeconds: e.bestSeconds, mistakes: e.mistakes, hints: 0, puzzleId: e.puzzleId, updatedAt: F.serverTimestamp(),
      }]);
    }
  }
  for (let k = 0; k < writes.length; k += 400) {          // a batch holds at most 500 writes
    const batch = F.writeBatch(db);
    for (const [ref, data] of writes.slice(k, k + 400)) batch.set(ref, data);
    await batch.commit();
  }
}

export async function fetchSudokuLeaderboard(difficulty, max = 100) {
  const { db, F } = await load();
  const q = F.query(F.collection(db, "sudokuLeaderboard", difficulty, "entries"), F.orderBy("bestSeconds"), F.limit(max));
  const snap = await F.getDocs(q);
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
}

// ---------- Crowns, Sun & Moon, Path, Nonogram ----------

const LOGIC_BOARDS = ["crowns", "sunmoon", "path", "nonogram"].flatMap((g) => ["easy", "medium", "hard"].map((d) => `${g}-${d}`));

/**
 * Everything the account has saved for the logic puzzles:
 * { saves: { [levelId]: save + savedAt }, stats: { done, bestClean } }. savedAt is in ms (server time).
 */
export async function pullLogic(uid) {
  const { db, F } = await load();
  const [saves, done, ...entries] = await Promise.all([
    F.getDocs(F.collection(db, "users", uid, "puzzleSaves")),
    F.getDocs(F.collection(db, "users", uid, "puzzleDone")),
    ...LOGIC_BOARDS.map((b) => F.getDoc(F.doc(db, "puzzleLeaderboard", b, "entries", uid))),
  ]);
  const out = { saves: {}, stats: { done: {}, bestClean: {} } };
  for (const d of saves.docs) {
    const { updatedAt, ...save } = d.data();
    out.saves[d.id] = { ...save, levelId: d.id, savedAt: updatedAt?.toMillis?.() ?? 0 };
  }
  for (const d of done.docs) {
    const { updatedAt, ...rec } = d.data();
    out.stats.done[d.id] = rec;
  }
  entries.forEach((snap, k) => {
    if (!snap.exists()) return;
    const e = snap.data();
    out.stats.bestClean[LOGIC_BOARDS[k]] = { bestSeconds: e.bestSeconds, levelId: e.levelId, name: e.name };
  });
  return out;
}

/** Saves (or, with save = null, deletes) one in-progress level. */
export async function pushLogicSave(uid, levelId, save) {
  const { db, F } = await load();
  const ref = F.doc(db, "users", uid, "puzzleSaves", levelId);
  if (!save) return F.deleteDoc(ref);
  const { game, board, seconds, hints, mistakes, hintSteps } = save;
  await F.setDoc(ref, { game, board, seconds: Math.floor(seconds), hints, mistakes, hintSteps: (hintSteps ?? []).slice(-200), updatedAt: F.serverTimestamp() });
}

/** Writes solved-level records and best clean times ({ ["game-difficulty"]: { bestSeconds, levelId } }) in batches. */
export async function pushLogicStats(uid, done, bestClean, name) {
  const { db, F } = await load();
  const writes = [];
  for (const [id, r] of Object.entries(done)) {
    writes.push([F.doc(db, "users", uid, "puzzleDone", id), {
      game: r.game, difficulty: r.difficulty, bestSeconds: r.bestSeconds, hints: r.hints, mistakes: r.mistakes,
      solvedAt: Math.floor(r.solvedAt ?? Date.now()), updatedAt: F.serverTimestamp(),
    }]);
  }
  if (name) {
    for (const [b, e] of Object.entries(bestClean)) {
      writes.push([F.doc(db, "puzzleLeaderboard", b, "entries", uid), {
        name, bestSeconds: e.bestSeconds, hints: 0, levelId: e.levelId, updatedAt: F.serverTimestamp(),
      }]);
    }
  }
  for (let k = 0; k < writes.length; k += 400) {
    const batch = F.writeBatch(db);
    for (const [ref, data] of writes.slice(k, k + 400)) batch.set(ref, data);
    await batch.commit();
  }
}

export async function fetchLogicLeaderboard(board, max = 100) {
  const { db, F } = await load();
  const q = F.query(F.collection(db, "puzzleLeaderboard", board, "entries"), F.orderBy("bestSeconds"), F.limit(max));
  const snap = await F.getDocs(q);
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
}

/** Short, friendly text for Firebase errors. */
export function errorText(err) {
  const code = err?.code ?? "";
  const map = {
    "auth/invalid-credential": "Wrong email or password.",
    "auth/wrong-password": "Wrong password.",
    "auth/user-not-found": "Wrong email or password.",
    "auth/invalid-email": "That email address doesn't look right.",
    "auth/email-already-in-use": "There's already an account with this email. Try signing in.",
    "auth/weak-password": "Use a password with at least 6 characters.",
    "auth/missing-password": "Enter your password.",
    "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
    "auth/network-request-failed": "No connection. Check your internet and try again.",
    "auth/requires-recent-login": "For safety, sign in again and then retry.",
    "auth/unauthorized-domain": "This website isn't on the Firebase authorized domains list.",
    "permission-denied": "The server refused this. (Are the Firestore rules published?)",
    "unavailable": "No connection to the server. Try again in a moment.",
  };
  if (map[code]) return map[code];
  if (err instanceof TypeError && /import|fetch|module/i.test(err.message)) return "Couldn't reach the sign-in service. Check your connection.";
  return "Something went wrong. Please try again.";
}
