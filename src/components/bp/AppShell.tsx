import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { LayoutDashboard, Compass, PlusCircle, Bot, ScrollText, UserRound, KeyRound, FlaskConical, RotateCcw, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useData } from "@/lib/data/DataProvider";
import { PersonAvatar } from "./primitives";
import { ProfileDialog } from "./ProfileDialog";
import { cn } from "@/lib/utils";
import { SOLANA_CLUSTER } from "@/lib/config";

const NAV = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/projects", label: "Discover", icon: Compass },
  { to: "/projects/new", label: "Publish", icon: PlusCircle },
  { to: "/agents", label: "Agents", icon: Bot },
  { to: "/ledger", label: "Ledger", icon: ScrollText },
];

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-md" aria-label="BuildProof home">
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden>
        <rect x="2" y="2" width="28" height="28" rx="8" fill="hsl(var(--primary))" />
        <rect x="8" y="9" width="16" height="3" rx="1.5" fill="hsl(var(--primary-foreground))" />
        <rect x="8" y="14.5" width="11" height="3" rx="1.5" fill="hsl(var(--chain))" />
        <rect x="8" y="20" width="7" height="3" rx="1.5" fill="hsl(var(--pulse))" />
      </svg>
      <span className="font-display text-lg font-bold tracking-tight">BuildProof</span>
    </Link>
  );
}

function SessionControls() {
  const { mode, session, signIn, me, state, demoPersona, setDemoPersona, resetDemo } = useData();
  const { publicKey } = useWallet();
  const [profileOpen, setProfileOpen] = useState(false);
  const personas = state?.profiles.filter((p) => p.isDemo) ?? [];

  return (
    <div className="flex items-center gap-2">
      {mode === "demo" && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="gap-1.5 border-dashed border-pulse/50 text-pulse hover:text-pulse">
              <FlaskConical className="h-4 w-4" />
              <span className="hidden sm:inline">{demoPersona ? personas.find((p) => p.id === demoPersona)?.displayName ?? "Persona" : "Demo"}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-72">
            <DropdownMenuLabel className="font-normal text-muted-foreground">
              Demo mode: data is stored in this browser only. Act as a demo persona to try owner and builder flows.
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setDemoPersona(null)}>{publicKey ? "Act as my connected wallet" : "No persona (connect a wallet)"}</DropdownMenuItem>
            {personas.map((p) => (
              <DropdownMenuItem key={p.id} onClick={() => setDemoPersona(p.id)} className={cn(demoPersona === p.id && "bg-accent")}>
                <PersonAvatar profile={p} size={22} link={false} className="mr-2 ring-0" />
                {p.displayName}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={resetDemo}>
              <RotateCcw className="mr-2 h-4 w-4" /> Reset demo data
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {session === "needs_signin" && mode === "api" && (
        <Button size="sm" variant="secondary" onClick={signIn} className="gap-1.5">
          <KeyRound className="h-4 w-4" /> Sign in
        </Button>
      )}
      {session === "signing_in" && (
        <Button size="sm" variant="secondary" disabled className="gap-1.5">
          <Loader2 className="h-4 w-4 animate-spin" /> Check wallet…
        </Button>
      )}
      {session === "signed_in" && (
        <Button size="sm" variant="ghost" className="gap-2 px-2" onClick={() => setProfileOpen(true)} aria-label={me ? "Edit profile" : "Create profile"}>
          {me ? <PersonAvatar profile={me} size={26} link={false} className="ring-0" /> : <UserRound className="h-4 w-4" />}
          <span className="hidden md:inline">{me ? me.displayName : "Create profile"}</span>
        </Button>
      )}
      <WalletMultiButton />
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
    </div>
  );
}

function ModeNotice() {
  const { mode, error } = useData();
  if (error)
    return (
      <div role="alert" className="border-b border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
        Can't load data: {error}
      </div>
    );
  if (mode === "demo")
    return (
      <div className="border-b border-dashed border-pulse/40 bg-pulse/5 px-4 py-2 text-sm text-pulse">
        Demo mode. Projects, people and votes marked “Demo” are sample content saved in this browser. Set <code className="font-mono text-xs">VITE_API_URL</code> to use the shared backend.
      </div>
    );
  return null;
}

export function AppShell({ children }: { children: ReactNode }) {
  const { session, me, mode } = useData();
  const [profileOpen, setProfileOpen] = useState(false);
  const location = useLocation();
  const needsProfile = session === "signed_in" && !me;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>
      <div className="hidden border-r bg-sidebar lg:block">
      <aside className="sticky top-0 flex h-screen flex-col px-4 py-5">
        <Logo />
        <nav className="mt-8 flex flex-col gap-1" aria-label="Main">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground", isActive && "bg-sidebar-accent font-medium text-sidebar-foreground")
              }
            >
              <n.icon className="h-4 w-4" aria-hidden />
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto space-y-3 text-xs text-muted-foreground">
          <p className="leading-relaxed">Bring an idea. Find a builder. Prove what you can create.</p>
          <div className="flex flex-wrap gap-1.5">
            <span className="rounded-full border px-2 py-0.5">Solana {SOLANA_CLUSTER}</span>
            <span className={cn("rounded-full border px-2 py-0.5", mode === "demo" && "border-dashed border-pulse/50 text-pulse")}>{mode === "api" ? "Shared backend" : "Demo data"}</span>
          </div>
        </div>
      </aside>
      </div>

      <div className="flex min-w-0 flex-col pb-20 lg:pb-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b bg-background/85 px-4 backdrop-blur md:px-8">
          <div className="lg:hidden">
            <Logo />
          </div>
          <div className="hidden lg:block" />
          <SessionControls />
        </header>
        <ModeNotice />
        {needsProfile && location.pathname !== "/" && (
          <div className="border-b bg-secondary px-4 py-2 text-sm md:px-8">
            Create a builder profile to join projects, vote and submit work.{" "}
            <button className="font-medium underline underline-offset-4" onClick={() => setProfileOpen(true)}>
              Create profile
            </button>
          </div>
        )}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-8">
          {children}
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-sidebar/95 backdrop-blur lg:hidden" aria-label="Main">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cn("flex flex-col items-center gap-0.5 py-2.5 text-[11px] text-muted-foreground", isActive && "text-foreground")}>
            <n.icon className="h-5 w-5" aria-hidden />
            {n.label}
          </NavLink>
        ))}
      </nav>
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
    </div>
  );
}
