import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import bs58 from "bs58";
import type { Candle, Profile, ProjectDocument, PublicState } from "@shared/types";
import type { Timeframe } from "@shared/market";
import type { CommandName } from "@shared/domain";
import { ApiAdapter, DemoAdapter, AdapterError, type DataAdapter } from "./adapters";
import { DATA_MODE } from "@/lib/config";
import { toast } from "@/hooks/use-toast";

type SessionStatus = "no_wallet" | "needs_signin" | "signing_in" | "signed_in";

interface DataContextValue {
  mode: "api" | "demo";
  state: PublicState | null;
  loading: boolean;
  error: string | null;
  actorId: string | null;
  me: Profile | null;
  session: SessionStatus;
  demoPersona: string | null;
  setDemoPersona: (id: string | null) => void;
  signIn: () => Promise<void>;
  refresh: () => Promise<void>;
  run: <T = any>(name: CommandName, input: unknown, opts?: { success?: string; silent?: boolean }) => Promise<T | null>;
  resetDemo: () => Promise<void>;
  authToken: string | null;
  /** Uploads one file (not yet attached to a project). Shows its own error toast; returns null on failure. */
  uploadDocument: (file: File) => Promise<ProjectDocument | null>;
  downloadDocument: (doc: Pick<ProjectDocument, "id" | "name" | "mime">) => Promise<void>;
  marketCandles: (startupId: string, tf: Timeframe) => Promise<Candle[]>;
  /** Market pages call this on an interval: advances demo bots (demo mode) and reloads state. */
  pulseMarket: () => Promise<void>;
}

const DataContext = createContext<DataContextValue | null>(null);
const adapter: DataAdapter = DATA_MODE === "api" ? new ApiAdapter() : new DemoAdapter();
const PERSONA_KEY = "buildproof.demo.persona";

export function DataProvider({ children }: { children: ReactNode }) {
  const { publicKey, signMessage } = useWallet();
  const wallet = publicKey?.toBase58() ?? null;
  const [state, setState] = useState<PublicState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [demoPersona, setPersona] = useState<string | null>(() => {
    if (adapter.mode !== "demo") return null;
    try {
      return localStorage.getItem(PERSONA_KEY);
    } catch {
      return null;
    }
  });

  // Who is acting? API: only a wallet with a verified signed session. Demo: persona or connected wallet.
  const actorId = adapter.mode === "demo" ? demoPersona ?? wallet : signedIn ? wallet : null;
  const actorRef = useRef(actorId);
  actorRef.current = actorId;

  useEffect(() => {
    let cancelled = false;
    setSignedIn(false);
    if (adapter.mode === "api" && wallet) {
      (adapter as ApiAdapter).verifySession(wallet).then((ok) => !cancelled && setSignedIn(ok));
    }
    return () => {
      cancelled = true;
    };
  }, [wallet]);

  const refresh = useCallback(async () => {
    try {
      const s = await adapter.getState(actorRef.current);
      setState(s);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? "Failed to load data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh, actorId]);

  // Keep UI in sync with the backend (other users' votes, joins...).
  useEffect(() => {
    if (adapter.mode !== "api") return;
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  const run = useCallback(
    async <T,>(name: CommandName, input: unknown, opts: { success?: string; silent?: boolean } = {}): Promise<T | null> => {
      try {
        const result = await adapter.command<T>(name, input, actorRef.current);
        await refresh();
        if (opts.success) toast({ title: opts.success });
        return result;
      } catch (e: any) {
        if (!opts.silent) {
          const err = e instanceof AdapterError ? e : null;
          toast({ title: err?.status === 401 ? "Sign in required" : "Action not completed", description: e?.message ?? "Unknown error", variant: "destructive" });
        }
        if (e instanceof AdapterError && e.status === 401) setSignedIn(false);
        return null;
      }
    },
    [refresh],
  );

  const signIn = useCallback(async () => {
    if (adapter.mode !== "api" || !wallet) return;
    if (!signMessage) {
      toast({ title: "Wallet cannot sign messages", description: "Use a wallet that supports message signing (e.g. Phantom, Solflare).", variant: "destructive" });
      return;
    }
    setSigningIn(true);
    try {
      await (adapter as ApiAdapter).signIn(wallet, signMessage, bs58.encode);
      setSignedIn(true);
      toast({ title: "Signed in", description: "Wallet ownership verified by message signature (no transaction)." });
    } catch (e: any) {
      toast({ title: "Sign-in failed", description: /reject/i.test(e?.message) ? "You rejected the signature request." : e?.message, variant: "destructive" });
    } finally {
      setSigningIn(false);
    }
  }, [wallet, signMessage]);

  const setDemoPersona = useCallback((id: string | null) => {
    setPersona(id);
    try {
      if (id) localStorage.setItem(PERSONA_KEY, id);
      else localStorage.removeItem(PERSONA_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const resetDemo = useCallback(async () => {
    if (adapter instanceof DemoAdapter) {
      adapter.reset();
      await refresh();
      toast({ title: "Demo data reset" });
    }
  }, [refresh]);

  const uploadDocument = useCallback(async (file: File) => {
    try {
      const doc = await adapter.uploadDocument(file, actorRef.current);
      await refresh();
      return doc;
    } catch (e: any) {
      toast({ title: "Upload failed", description: e?.message ?? "Unknown error", variant: "destructive" });
      if (e instanceof AdapterError && e.status === 401) setSignedIn(false);
      return null;
    }
  }, [refresh]);

  const downloadDocument = useCallback(async (doc: Pick<ProjectDocument, "id" | "name" | "mime">) => {
    try {
      const blob = await adapter.fetchDocument(doc, actorRef.current);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.name;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e: any) {
      toast({ title: "Couldn't open the document", description: e?.message ?? "Unknown error", variant: "destructive" });
    }
  }, []);

  const marketCandles = useCallback((startupId: string, tf: Timeframe) => adapter.marketCandles(startupId, tf), []);
  const pulseMarket = useCallback(async () => {
    adapter.tickMarket?.();
    await refresh();
  }, [refresh]);

  const session: SessionStatus = !wallet && !(adapter.mode === "demo" && demoPersona) ? "no_wallet" : signingIn ? "signing_in" : actorId ? "signed_in" : "needs_signin";
  const me = useMemo(() => state?.profiles.find((p) => p.id === actorId) ?? null, [state, actorId]);

  const value: DataContextValue = {
    mode: adapter.mode,
    state,
    loading,
    error,
    actorId,
    me,
    session,
    demoPersona,
    setDemoPersona,
    signIn,
    refresh,
    run,
    resetDemo,
    authToken: adapter.authToken(actorId),
    uploadDocument,
    downloadDocument,
    marketCandles,
    pulseMarket,
  };
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData must be used inside DataProvider");
  return ctx;
}
