import { initializeApp, getApps, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type Auth,
} from "firebase/auth";
import { getFirestore, doc, setDoc } from "firebase/firestore";
import { getStorage, ref, uploadBytes, getDownloadURL } from "firebase/storage";
import type { LeaderboardEntry, PublicUserProfile } from "@/types/review";

export const firebaseWebConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || "",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() || "",
  messagingSenderId:
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() || "",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "",
};

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    firebaseWebConfig.apiKey &&
      firebaseWebConfig.authDomain &&
      firebaseWebConfig.projectId &&
      firebaseWebConfig.appId
  );
}

export function isFirebaseStorageConfigured(): boolean {
  return Boolean(
    isFirebaseClientConfigured() && firebaseWebConfig.storageBucket
  );
}

let cachedApp: FirebaseApp | null = null;

function getFirebaseApp(): FirebaseApp {
  if (!isFirebaseClientConfigured()) {
    throw new Error("Firebase is not configured yet.");
  }
  if (!cachedApp) {
    cachedApp =
      getApps().length > 0 ? getApps()[0] : initializeApp(firebaseWebConfig);
  }
  return cachedApp;
}

function getFirebaseClientAuth(): Auth {
  return getAuth(getFirebaseApp());
}

export async function signInWithFirebaseGoogle(): Promise<{
  idToken: string;
  email: string;
  name: string;
}> {
  const auth = getFirebaseClientAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  const idToken = await cred.user.getIdToken();
  const email = (cred.user.email || "").toLowerCase();
  const name = cred.user.displayName || email.split("@")[0] || "SiteScope User";
  if (!idToken || !email) {
    throw new Error("Google sign-in did not return a verified email address.");
  }
  return { idToken, email, name };
}

export async function signOutFirebaseClient(): Promise<void> {
  if (!isFirebaseClientConfigured()) return;
  try {
    const auth = getFirebaseClientAuth();
    await signOut(auth);
  } catch {
    // ignore sign-out error if already signed out
  }
}

/**
 * Best-effort Firebase Storage upload for pre-moderated user images (avatars/feedback).
 * Returns downloadURL if Firebase Storage succeeds, or null so caller can seamlessly use
 * server-moderated Vercel Blob / SiteScope storage without failing.
 */
export async function uploadImageToFirebaseStorage(params: {
  file: File;
  folder: "avatars" | "feedback";
  ownerKey: string;
}): Promise<string | null> {
  if (!isFirebaseStorageConfigured()) return null;
  try {
    const app = getFirebaseApp();
    const auth = getAuth(app);
    if (!auth.currentUser) {
      // Only write directly via Firebase client SDK when Firebase user session is active
      return null;
    }
    const storage = getStorage(app);
    const safeOwner = params.ownerKey.replace(/[^a-z0-9_-]/gi, "_").slice(0, 40);
    const ext = params.file.type.includes("png")
      ? "png"
      : params.file.type.includes("webp")
        ? "webp"
        : params.file.type.includes("gif")
          ? "gif"
          : "jpg";
    const path = `sitescope/${params.folder}/${safeOwner}-${Date.now()}.${ext}`;
    const storageRef = ref(storage, path);
    await uploadBytes(storageRef, params.file, {
      contentType: params.file.type || "image/jpeg",
    });
    return await getDownloadURL(storageRef);
  } catch {
    return null;
  }
}

/**
 * Best-effort Firestore mirror so authenticated Firebase users also replicate
 * public leaderboard / profile documents into Firestore when security rules permit.
 */
export async function syncLeaderboardEntryToFirestore(
  entry: LeaderboardEntry
): Promise<void> {
  if (!isFirebaseClientConfigured()) return;
  try {
    const app = getFirebaseApp();
    const auth = getAuth(app);
    if (!auth.currentUser) return;
    const db = getFirestore(app);
    await setDoc(doc(db, "sitescope_leaderboard", entry.id), entry, {
      merge: true,
    });
  } catch {
    // Non-blocking: MongoDB + Neon Postgres remain authoritative
  }
}

export async function syncUserProfileToFirestore(
  profile: PublicUserProfile
): Promise<void> {
  if (!isFirebaseClientConfigured()) return;
  try {
    const app = getFirebaseApp();
    const auth = getAuth(app);
    if (!auth.currentUser) return;
    const db = getFirestore(app);
    await setDoc(doc(db, "sitescope_profiles", profile.handle), profile, {
      merge: true,
    });
  } catch {
    // Non-blocking mirror
  }
}
