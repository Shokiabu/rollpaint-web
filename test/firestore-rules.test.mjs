// Tests firestore.rules against the local Firestore emulator (nothing touches the real project).
// Run: npm run test:rules   (needs Java; installs the Firebase tools as dev dependencies on first `npm install`)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs, query, orderBy, limit, serverTimestamp } from "firebase/firestore";

const env = await initializeTestEnvironment({
  projectId: "demo-rollpaint",
  firestore: { rules: readFileSync(fileURLToPath(new URL("../firestore.rules", import.meta.url)), "utf8") },
});

const alice = env.authenticatedContext("alice").firestore();
const bob = env.authenticatedContext("bob").firestore();
const anon = env.unauthenticatedContext().firestore();

const progress = { records: { 1: { stars: 3, bestTiles: 92, bestMoves: 30 } }, updatedAt: serverTimestamp() };
const entry = (o = {}) => ({ name: "Alice", stars: 3, levels: 1, tiles: 92, updatedAt: serverTimestamp(), ...o });

let n = 0;
async function check(label, p) { await p; n++; console.log("  ok  " + label); }

// users/{uid}: private
await check("owner writes own progress", assertSucceeds(setDoc(doc(alice, "users/alice"), progress)));
await check("owner reads own progress", assertSucceeds(getDoc(doc(alice, "users/alice"))));
await check("other user can't read it", assertFails(getDoc(doc(bob, "users/alice"))));
await check("signed-out can't read it", assertFails(getDoc(doc(anon, "users/alice"))));
await check("other user can't write it", assertFails(setDoc(doc(bob, "users/alice"), progress)));
await check("signed-out can't write", assertFails(setDoc(doc(anon, "users/x"), progress)));
await check("extra fields rejected", assertFails(setDoc(doc(alice, "users/alice"), { ...progress, admin: true })));
await check("client clock rejected", assertFails(setDoc(doc(alice, "users/alice"), { ...progress, updatedAt: new Date(0) })));
await check("other user can't delete it", assertFails(deleteDoc(doc(bob, "users/alice"))));

// leaderboard/{uid}: public read, owner write with checked values
await check("owner writes own entry", assertSucceeds(setDoc(doc(alice, "leaderboard/alice"), entry())));
await check("anyone can read entries", assertSucceeds(getDocs(query(collection(anon, "leaderboard"), orderBy("stars", "desc"), limit(100)))));
await check("can't write someone else's entry", assertFails(setDoc(doc(bob, "leaderboard/alice"), entry({ name: "Bob" }))));
await check("signed-out can't write entries", assertFails(setDoc(doc(anon, "leaderboard/zed"), entry())));
await check("too many stars rejected", assertFails(setDoc(doc(alice, "leaderboard/alice"), entry({ stars: 4 }))));
await check("too few stars rejected", assertFails(setDoc(doc(alice, "leaderboard/alice"), entry({ stars: 0 }))));
await check("more than 50 levels rejected", assertFails(setDoc(doc(alice, "leaderboard/alice"), entry({ levels: 51, stars: 153 }))));
await check("non-integer stars rejected", assertFails(setDoc(doc(alice, "leaderboard/alice"), entry({ stars: 2.5 }))));
await check("empty name rejected", assertFails(setDoc(doc(alice, "leaderboard/alice"), entry({ name: "" }))));
await check("21-char name rejected", assertFails(setDoc(doc(alice, "leaderboard/alice"), entry({ name: "x".repeat(21) }))));
await check("extra fields rejected", assertFails(setDoc(doc(alice, "leaderboard/alice"), entry({ verified: true }))));
await check("150 stars over 50 levels allowed", assertSucceeds(setDoc(doc(alice, "leaderboard/alice"), entry({ levels: 50, stars: 150, tiles: 4000 }))));
await check("other user can't delete entry", assertFails(deleteDoc(doc(bob, "leaderboard/alice"))));
await check("owner deletes own entry", assertSucceeds(deleteDoc(doc(alice, "leaderboard/alice"))));
await check("owner deletes own progress", assertSucceeds(deleteDoc(doc(alice, "users/alice"))));

// Sudoku: private saves and records, public leaderboard of clean solves
const save = (o = {}) => ({ puzzleId: "easy-001", values: "0".repeat(81), notes: Array(81).fill(0), mistakes: 1, hints: 0,
  seconds: 120, unranked: false, updatedAt: serverTimestamp(), ...o });
const done = (o = {}) => ({ difficulty: "easy", bestSeconds: 300, mistakes: 0, hints: 0, solvedAt: 1765000000000, updatedAt: serverTimestamp(), ...o });
const sEntry = (o = {}) => ({ name: "Alice", bestSeconds: 300, mistakes: 0, hints: 0, puzzleId: "easy-001", updatedAt: serverTimestamp(), ...o });

await check("sudoku: owner saves a game", assertSucceeds(setDoc(doc(alice, "users/alice/sudokuSaves/easy"), save())));
await check("sudoku: owner reads own saves", assertSucceeds(getDocs(collection(alice, "users/alice/sudokuSaves"))));
await check("sudoku: other user can't read saves", assertFails(getDoc(doc(bob, "users/alice/sudokuSaves/easy"))));
await check("sudoku: other user can't write saves", assertFails(setDoc(doc(bob, "users/alice/sudokuSaves/easy"), save())));
await check("sudoku: unknown difficulty rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuSaves/insane"), save())));
await check("sudoku: puzzle of another difficulty rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuSaves/easy"), save({ puzzleId: "hard-001" }))));
await check("sudoku: 4 mistakes rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuSaves/easy"), save({ mistakes: 4 }))));
await check("sudoku: negative hints rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuSaves/easy"), save({ hints: -1 }))));
await check("sudoku: bad grid rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuSaves/easy"), save({ values: "x".repeat(81) }))));
await check("sudoku: owner deletes a save", assertSucceeds(deleteDoc(doc(alice, "users/alice/sudokuSaves/easy"))));

await check("sudoku: owner records a solve", assertSucceeds(setDoc(doc(alice, "users/alice/sudokuDone/easy-001"), done())));
await check("sudoku: other user can't read solves", assertFails(getDoc(doc(bob, "users/alice/sudokuDone/easy-001"))));
await check("sudoku: zero time rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuDone/easy-002"), done({ bestSeconds: 0 }))));
await check("sudoku: fractional time rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuDone/easy-002"), done({ bestSeconds: 1.5 }))));
await check("sudoku: 3 mistakes allowed in records", assertSucceeds(setDoc(doc(alice, "users/alice/sudokuDone/easy-002"), done({ mistakes: 3, hints: 4 }))));
await check("sudoku: id/difficulty mismatch rejected", assertFails(setDoc(doc(alice, "users/alice/sudokuDone/easy-003"), done({ difficulty: "hard" }))));

await check("sudoku: owner writes leaderboard entry", assertSucceeds(setDoc(doc(alice, "sudokuLeaderboard/easy/entries/alice"), sEntry())));
await check("sudoku: anyone reads the leaderboard", assertSucceeds(getDocs(query(collection(anon, "sudokuLeaderboard/easy/entries"), orderBy("bestSeconds"), limit(100)))));
await check("sudoku: can't write someone else's entry", assertFails(setDoc(doc(bob, "sudokuLeaderboard/easy/entries/alice"), sEntry({ name: "Bob" }))));
await check("sudoku: entry with hints rejected", assertFails(setDoc(doc(bob, "sudokuLeaderboard/easy/entries/bob"), sEntry({ hints: 1 }))));
await check("sudoku: entry with 3 mistakes rejected", assertFails(setDoc(doc(bob, "sudokuLeaderboard/easy/entries/bob"), sEntry({ mistakes: 3 }))));
await check("sudoku: slower time can't replace a faster one", assertFails(setDoc(doc(alice, "sudokuLeaderboard/easy/entries/alice"), sEntry({ bestSeconds: 400 }))));
await check("sudoku: faster time and new name allowed", assertSucceeds(setDoc(doc(alice, "sudokuLeaderboard/easy/entries/alice"), sEntry({ bestSeconds: 250, name: "Al" }))));
await check("sudoku: unknown difficulty board rejected", assertFails(setDoc(doc(alice, "sudokuLeaderboard/insane/entries/alice"), sEntry())));
await check("sudoku: owner deletes own entry", assertSucceeds(deleteDoc(doc(alice, "sudokuLeaderboard/easy/entries/alice"))));

// anything else is closed
await check("unknown collection closed", assertFails(setDoc(doc(alice, "notes/x"), { a: 1 })));
await check("unknown collection unreadable", assertFails(getDoc(doc(anon, "notes/x"))));

await env.cleanup();
console.log(`OK: ${n} Firestore rule checks passed.`);
