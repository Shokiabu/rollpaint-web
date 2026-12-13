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

// anything else is closed
await check("unknown collection closed", assertFails(setDoc(doc(alice, "notes/x"), { a: 1 })));
await check("unknown collection unreadable", assertFails(getDoc(doc(anon, "notes/x"))));

await env.cleanup();
console.log(`OK: ${n} Firestore rule checks passed.`);
