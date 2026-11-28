// Checks firestore.rules against the local emulator, using the same client SDK the
// browser uses (so this is what someone could do from the browser console).
//
//   firebase emulators:start --only auth,firestore     (repo root, in one terminal)
//   npm run test:rules                                  (frontend/, in another)

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from "firebase/auth";
import {
  addDoc, collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs,
  getFirestore, increment, serverTimestamp, setDoc, updateDoc, writeBatch,
} from "firebase/firestore";

const PROJECT = "demo-capitol-ledger";
const run = Date.now();
const apps = [];

/** A separate Firebase app per person, like two different browsers. */
async function person(name) {
  const app = initializeApp({ apiKey: "demo-key", projectId: PROJECT }, `${name}-${run}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  if (name === "anon") return { db };
  const { user } = await createUserWithEmailAndPassword(auth, `${name}-${run}@example.test`, "emulator-pass-1");
  return { db, uid: user.uid };
}

const denied = (p) => assert.rejects(p, (e) => e.code === "permission-denied");

let alice, bob, anon;
before(async () => {
  [alice, bob, anon] = await Promise.all([person("alice"), person("bob"), person("anon")]);
  await setDoc(doc(alice.db, "users", alice.uid), { displayName: "Alice" });
  await setDoc(doc(alice.db, "users", alice.uid, "follows", "bill-119-hr-1"), { kind: "bill", billId: "119-hr-1" });
});
after(() => Promise.all(apps.map(deleteApp)));

test("a user can read and write their own profile and follows", async () => {
  assert.equal((await getDoc(doc(alice.db, "users", alice.uid))).data().displayName, "Alice");
  assert.equal((await getDocs(collection(alice.db, "users", alice.uid, "follows"))).size, 1);
});

test("another user cannot read or write someone's profile or follows", async () => {
  await denied(getDoc(doc(bob.db, "users", alice.uid)));
  await denied(getDocs(collection(bob.db, "users", alice.uid, "follows")));
  await denied(setDoc(doc(bob.db, "users", alice.uid, "follows", "x"), { kind: "bill" }));
  await denied(getDocs(collection(anon.db, "users", alice.uid, "follows")));
});

test("users cannot create their own notifications, only mark them read", async () => {
  await denied(setDoc(doc(alice.db, "users", alice.uid, "notifications", "n1"), { read: false }));
});

test("comments: public read, post as yourself, delete only your own", async () => {
  const comment = (uid) => ({
    billId: "119-hr-1", uid, displayName: "Alice", text: "Hello", createdAt: serverTimestamp(),
  });
  const ref = await addDoc(collection(alice.db, "comments"), comment(alice.uid));
  assert.equal((await getDoc(doc(anon.db, "comments", ref.id))).data().text, "Hello");

  await denied(addDoc(collection(bob.db, "comments"), comment(alice.uid))); // pretending to be Alice
  await denied(addDoc(collection(anon.db, "comments"), comment("nobody"))); // not signed in
  await denied(addDoc(collection(alice.db, "comments"), { ...comment(alice.uid), text: "" }));
  await denied(updateDoc(doc(alice.db, "comments", ref.id), { text: "edited" }));
  await denied(deleteDoc(doc(bob.db, "comments", ref.id)));
  await deleteDoc(doc(alice.db, "comments", ref.id));
});

test("comment likes: once per user, and the count only moves with the like", async () => {
  const ref = await addDoc(collection(alice.db, "comments"), {
    billId: "119-hr-1", uid: alice.uid, displayName: "Alice", text: "Like me", likeCount: 0, createdAt: serverTimestamp(),
  });
  const bobRef = doc(bob.db, "comments", ref.id);
  const like = (who, uid, delta) => {
    const batch = writeBatch(who.db);
    const likeRef = doc(who.db, "comments", ref.id, "likes", uid);
    if (delta > 0) batch.set(likeRef, { createdAt: serverTimestamp() });
    else batch.delete(likeRef);
    batch.update(doc(who.db, "comments", ref.id), { likeCount: increment(delta) });
    return batch.commit();
  };

  await like(bob, bob.uid, 1);
  assert.equal((await getDoc(bobRef)).data().likeCount, 1);
  await denied(like(bob, bob.uid, 1)); // second like
  await denied(updateDoc(bobRef, { likeCount: 50 })); // count without a like doc
  await denied(like(bob, alice.uid, 1)); // liking as someone else
  await denied(updateDoc(bobRef, { text: "edited" }));
  await like(bob, bob.uid, -1);
  assert.equal((await getDoc(bobRef)).data().likeCount, 0);
  await deleteDoc(doc(alice.db, "comments", ref.id));
});

test("replies and reports", async () => {
  const parent = await addDoc(collection(alice.db, "comments"), {
    billId: "119-hr-1", uid: alice.uid, displayName: "Alice", text: "Parent", createdAt: serverTimestamp(),
  });
  const reply = await addDoc(collection(bob.db, "comments"), {
    billId: "119-hr-1", uid: bob.uid, displayName: "Bob", text: "Reply", likeCount: 0,
    replyToId: parent.id, replyToName: "Alice", createdAt: serverTimestamp(),
  });
  await denied(addDoc(collection(bob.db, "comments"), { // replyToId without replyToName
    billId: "119-hr-1", uid: bob.uid, displayName: "Bob", text: "x", replyToId: parent.id, createdAt: serverTimestamp(),
  }));
  await denied(addDoc(collection(bob.db, "comments"), { // starting with likes
    billId: "119-hr-1", uid: bob.uid, displayName: "Bob", text: "x", likeCount: 99, createdAt: serverTimestamp(),
  }));

  const report = { commentId: parent.id, billId: "119-hr-1", uid: bob.uid, createdAt: serverTimestamp() };
  await setDoc(doc(bob.db, "reports", `${bob.uid}_${parent.id}`), report);
  await denied(setDoc(doc(bob.db, "reports", `${bob.uid}_${parent.id}`), report)); // twice
  await denied(setDoc(doc(bob.db, "reports", `${alice.uid}_${parent.id}`), { ...report, uid: alice.uid })); // as Alice
  await denied(getDoc(doc(bob.db, "reports", `${bob.uid}_${parent.id}`))); // reading reports

  await deleteDoc(doc(bob.db, "comments", reply.id));
  await deleteDoc(doc(alice.db, "comments", parent.id));
});
