import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { consumeMagicToken } from "@/lib/storage";

export const hasGoogleAuth = Boolean(
  process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET
);

export const hasEmailSmtp = Boolean(process.env.EMAIL_SERVER);

const providers = [
  ...(hasGoogleAuth
    ? [
        Google({
          clientId: process.env.AUTH_GOOGLE_ID!,
          clientSecret: process.env.AUTH_GOOGLE_SECRET!,
          authorization: { params: { prompt: "select_account" } },
        }),
      ]
    : []),
  Credentials({
    id: "email-link",
    name: "Email Link",
    credentials: {
      token: { label: "Token", type: "text" },
      demoEmail: { label: "Demo Email", type: "email" },
      mode: { label: "Mode", type: "text" },
    },
    async authorize(credentials) {
      if (!credentials) return null;

      // Local demo Google sign-in fallback when Google OAuth keys are not set
      if (credentials.mode === "demo-google" && !hasGoogleAuth) {
        const email =
          typeof credentials.demoEmail === "string" && credentials.demoEmail.includes("@")
            ? credentials.demoEmail.trim().toLowerCase()
            : "reviewer@sitescope.local";
        return {
          id: email,
          email,
          name: email.split("@")[0],
        };
      }

      // Magic link token verification
      if (typeof credentials.token === "string" && credentials.token.length > 10) {
        const verifiedEmail = await consumeMagicToken(credentials.token);
        if (!verifiedEmail) return null;
        return {
          id: verifiedEmail,
          email: verifiedEmail,
          name: verifiedEmail.split("@")[0],
        };
      }

      return null;
    },
  }),
];

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  trustHost: true,
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/submit",
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user?.email) {
        token.email = user.email.toLowerCase();
        token.name = user.name ?? user.email.split("@")[0];
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.email) {
        session.user.email = String(token.email).toLowerCase();
        session.user.name = (token.name as string) || session.user.email.split("@")[0];
      }
      return session;
    },
  },
});
