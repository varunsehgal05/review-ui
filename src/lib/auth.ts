import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import {
  consumeMagicToken,
  upsertOAuthUser,
  verifyUserCredentials,
} from "@/lib/storage";

export const hasGoogleAuth = Boolean(
  process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET
);

export const hasEmailSmtp = Boolean(process.env.EMAIL_SERVER);

export const allowDemoAuth =
  process.env.ALLOW_DEMO_AUTH === "true" ||
  process.env.NODE_ENV !== "production";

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
    id: "password",
    name: "Email & Password",
    credentials: {
      email: { label: "Email", type: "email" },
      password: { label: "Password", type: "password" },
    },
    async authorize(credentials) {
      const email =
        typeof credentials?.email === "string" ? credentials.email.trim() : "";
      const password =
        typeof credentials?.password === "string" ? credentials.password : "";
      if (!email || !password) return null;

      const user = await verifyUserCredentials(email, password);
      if (!user) return null;

      return {
        id: user.email,
        email: user.email,
        name: user.name,
      };
    },
  }),
  Credentials({
    id: "email-link",
    name: "Email Link",
    credentials: {
      token: { label: "Token", type: "text" },
      demoEmail: { label: "Demo Email", type: "email" },
      demoName: { label: "Demo Name", type: "text" },
      mode: { label: "Mode", type: "text" },
    },
    async authorize(credentials) {
      if (!credentials) return null;

      if (credentials.mode === "demo-google" && !hasGoogleAuth && allowDemoAuth) {
        const email =
          typeof credentials.demoEmail === "string" &&
          credentials.demoEmail.includes("@")
            ? credentials.demoEmail.trim().toLowerCase()
            : "varun@sitescope.local";
        const name =
          typeof credentials.demoName === "string" &&
          credentials.demoName.trim().length > 0
            ? credentials.demoName.trim()
            : email.split("@")[0];
        await upsertOAuthUser(email, name, "quick-demo");
        return {
          id: email,
          email,
          name,
        };
      }

      if (typeof credentials.token === "string" && credentials.token.length > 10) {
        const verifiedEmail = await consumeMagicToken(credentials.token);
        if (!verifiedEmail) return null;
        await upsertOAuthUser(
          verifiedEmail,
          verifiedEmail.split("@")[0],
          "email-link"
        );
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
    async signIn({ user, account }) {
      if (account?.provider === "google" && user?.email) {
        await upsertOAuthUser(
          user.email,
          user.name || user.email.split("@")[0],
          "google"
        );
      }
      return true;
    },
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
        session.user.name =
          (token.name as string) || session.user.email.split("@")[0];
      }
      return session;
    },
  },
});
