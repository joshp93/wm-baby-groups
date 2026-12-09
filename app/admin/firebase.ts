import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFunctions } from "firebase/functions";

/**
 * Firebase web config. Public by design — it identifies the project, it does
 * not grant access. Everything sensitive is enforced by functions and rules.
 */
const config = {
  apiKey: "AIzaSyBzHKRYMerEmZ4Y_1FXMD5SDDQGIBo0mGs",
  authDomain: "wm-baby-groups.firebaseapp.com",
  projectId: "wm-baby-groups",
  storageBucket: "wm-baby-groups.firebasestorage.app",
  messagingSenderId: "725039843148",
  appId: "1:725039843148:web:e7496971032126e740b1e9",
};

const app = getApps().length > 0 ? getApp() : initializeApp(config);

export const auth = getAuth(app);
export const functions = getFunctions(app, "europe-west2");
