// Accounts (Firebase Auth, email + password) and cloud data (Firestore).
// Firebase is loaded from Google's CDN only when needed, so the game itself still works offline or if the CDN is blocked.
// No Analytics: only the app, auth and Firestore Lite modules are loaded.
//
// Firestore layout (see firestore.rules):
//   users/{uid}        { records, updatedAt }                     private to that user
//   leaderboard/{uid}  { name, stars, levels, tiles, updatedAt }  readable by anyone, written only by its owner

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
  await batch.commit();
  await A.deleteUser(user);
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
