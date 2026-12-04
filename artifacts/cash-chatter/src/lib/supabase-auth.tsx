import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const supabaseKey = (
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ||
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)
)?.trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseKey
    ? createClient(supabaseUrl, supabaseKey, {
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
        },
      })
    : null;

type SupabaseAuthState = {
  isLoaded: boolean;
  isSignedIn: boolean;
  userId: string | null;
  accessToken: string | null;
  session: Session | null;
  isConfigured: boolean;
  sessionExchangeError: string | null;
  setSessionExchangeError: (message: string | null) => void;
  signOut: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
};

const SupabaseAuthContext = createContext<SupabaseAuthState>({
  isLoaded: true,
  isSignedIn: false,
  userId: null,
  accessToken: null,
  session: null,
  isConfigured: false,
  sessionExchangeError: null,
  setSessionExchangeError: () => {},
  signOut: async () => {},
  getAccessToken: async () => null,
});

export function SupabaseAuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [isLoaded, setIsLoaded] = useState(!supabase);
  const [sessionExchangeError, setSessionExchangeError] = useState<string | null>(null);
  const latestTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!supabase) {
      setIsLoaded(true);
      return;
    }

    let active = true;
    const applySession = (nextSession: Session | null) => {
      const nextToken = nextSession?.access_token ?? null;
      if (nextToken && nextToken === latestTokenRef.current) {
        setIsLoaded(true);
        return;
      }
      latestTokenRef.current = nextToken;
      if (!nextSession) {
        setSessionExchangeError(null);
      }
      setSession(nextSession);
      setIsLoaded(true);
    };

    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      applySession(data.session ?? null);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      applySession(nextSession ?? null);
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const value: SupabaseAuthState = {
    isLoaded,
    isSignedIn: Boolean(session?.user),
    userId: session?.user?.id ?? null,
    accessToken: session?.access_token ?? null,
    session,
    isConfigured: isSupabaseConfigured,
    sessionExchangeError,
    setSessionExchangeError,
    signOut: async () => {
      setSessionExchangeError(null);
      if (!supabase) return;
      await supabase.auth.signOut();
    },
    getAccessToken: async () => {
      if (!supabase) return null;
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
  };

  return (
    <SupabaseAuthContext.Provider value={value}>
      {children}
    </SupabaseAuthContext.Provider>
  );
}

export function useSupabaseAuth() {
  return useContext(SupabaseAuthContext);
}
