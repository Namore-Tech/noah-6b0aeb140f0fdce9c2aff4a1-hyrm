import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { LayoutDashboard, Compass, Radio, Plus, Bot, ScrollText, UserRound, KeyRound, FlaskConical, RotateCcw, Loader2, Sun, Moon, Info, CandlestickChart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useData } from "@/lib/data/DataProvider";
import { useTheme } from "@/lib/theme";
import { PersonAvatar } from "./primitives";
import { ProfileDialog } from "./ProfileDialog";
import { cn } from "@/lib/utils";
import { SOLANA_CLUSTER } from "@/lib/config";

const NAV: { to: string; label: string; short?: string; icon: typeof Compass; end?: boolean }[] = [
  { to: "/", label: "Home", icon: LayoutDashboard, end: true },
  { to: "/projects", label: "Discover", icon: Compass },
  { to: "/questpulse", label: "QuestPulse", short: "Pulse", icon: Radio },
  { to: "/market", label: "Market", icon: CandlestickChart },
  { to: "/projects/new", label: "Publish", icon: Plus },
  { to: "/agents", label: "Agents", icon: Bot },
  { to: "/ledger", label: "Ledger", icon: ScrollText },
];

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-xl" aria-label="BuildProof home">
      <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden className="shrink-0">
        <rect x="1" y="1" width="30" height="30" rx="9" fill="hsl(var(--foreground))" />
        <rect x="8" y="9" width="16" height="3" rx="1.5" fill="hsl(var(--background))" />
        <rect x="8" y="14.5" width="11" height="3" rx="1.5" fill="hsl(var(--brand))" />
        <rect x="8" y="20" width="6" height="3" rx="1.5" fill="hsl(var(--background) / 0.55)" />
      </svg>
      {!compact && <span className="text-base font-medium">BuildProof</span>}
    </Link>
  );
}

function ThemeToggle() {
  const { resolved, toggle } = useTheme();
  const dark = resolved === "dark";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} className="relative h-9 w-9 overflow-hidden">
          <Sun className={cn("absolute h-4 w-4 transition-[transform,opacity] duration-base ease-smooth", dark ? "-rotate-90 scale-50 opacity-0" : "rotate-0 scale-100 opacity-100")} />
          <Moon className={cn("absolute h-4 w-4 transition-[transform,opacity] duration-base ease-smooth", dark ? "rotate-0 scale-100 opacity-100" : "rotate-90 scale-50 opacity-0")} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{dark ? "Light mode" : "Dark mode"}</TooltipContent>
    </Tooltip>
  );
}

function SessionControls() {
  const { mode, session, signIn, me, state, demoPersona, setDemoPersona, resetDemo } = useData();
  const { publicKey } = useWallet();
  const [profileOpen, setProfileOpen] = useState(false);
  const personas = state?.profiles.filter((p) => p.isDemo) ?? [];
  const persona = personas.find((p) => p.id === demoPersona);

  return (
    <div className="flex items-center gap-1.5">
      {mode === "demo" && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-9 gap-1.5 text-muted-foreground hover:text-foreground" aria-label="Demo persona">
              {persona ? <PersonAvatar profile={persona} size={22} link={false} className="ring-0" /> : <FlaskConical className="h-4 w-4" />}
              <span className="hidden sm:inline">{persona ? persona.displayName.replace(" (demo)", "") : "Act as"}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Act as a demo persona. Data stays in this browser</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setDemoPersona(null)}>{publicKey ? "My connected wallet" : "No persona"}</DropdownMenuItem>
            {personas.map((p) => (
              <DropdownMenuItem key={p.id} onClick={() => setDemoPersona(p.id)} className={cn(demoPersona === p.id && "bg-foreground/[0.06]")}>
                <PersonAvatar profile={p} size={20} link={false} className="ring-0" />
                {p.displayName}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={resetDemo}>
              <RotateCcw /> Reset demo data
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {session === "needs_signin" && mode === "api" && (
        <Button size="sm" variant="secondary" onClick={signIn} className="h-9 gap-1.5">
          <KeyRound className="h-4 w-4" /> Sign in
        </Button>
      )}
      {session === "signing_in" && (
        <Button size="sm" variant="secondary" disabled className="h-9 gap-1.5">
          <Loader2 className="h-4 w-4 animate-spin" /> Check wallet
        </Button>
      )}
      {session === "signed_in" && !(mode === "demo" && persona) && (
        <Button size="sm" variant="ghost" className="h-9 gap-2 px-2" onClick={() => setProfileOpen(true)} aria-label={me ? "Edit profile" : "Create profile"}>
          {me ? <PersonAvatar profile={me} size={24} link={false} className="ring-0" /> : <UserRound className="h-4 w-4" />}
          <span className="hidden md:inline">{me ? me.displayName : "Create profile"}</span>
        </Button>
      )}
      <ThemeToggle />
      <WalletMultiButton />
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { session, me, mode, error } = useData();
  const [profileOpen, setProfileOpen] = useState(false);
  const location = useLocation();
  const reduce = useReducedMotion();
  const needsProfile = session === "signed_in" && !me;

  return (
    <div className="min-h-screen pb-16 md:pb-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>

      <header className="topbar sticky top-0 z-30 border-b border-border">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-6 px-4 lg:px-6">
          <Logo />
          <nav className="hidden h-full items-stretch gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  cn(
                    "relative flex items-center gap-1.5 px-2.5 text-sm text-muted-foreground transition-colors duration-fast hover:text-foreground",
                    isActive && !(n.to === "/projects" && location.pathname === "/projects/new") && "text-foreground after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand",
                  )
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-3">
            {mode === "demo" ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="hidden cursor-default items-center gap-1.5 text-xs text-muted-foreground lg:inline-flex">
                    <FlaskConical className="h-3.5 w-3.5" aria-hidden /> Demo data
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-[260px]">Sample people and projects are marked Demo and saved in this browser. Set VITE_API_URL to use the shared backend.</TooltipContent>
              </Tooltip>
            ) : (
              <span className="hidden items-center gap-1.5 text-xs text-muted-foreground lg:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-up" aria-hidden /> Live
              </span>
            )}
            <span className="hidden items-center gap-1.5 text-xs text-muted-foreground xl:inline-flex" title={`Solana ${SOLANA_CLUSTER}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-chain" aria-hidden /> {SOLANA_CLUSTER}
            </span>
            <SessionControls />
          </div>
        </div>
        {error && (
          <div role="alert" className="border-t border-destructive/20 bg-destructive/10 px-4 py-1.5 text-sm text-destructive lg:px-6">
            Can't load data: {error}
          </div>
        )}
        {needsProfile && location.pathname !== "/" && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-1.5 text-sm lg:px-6">
            <Info className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span className="text-muted-foreground">Create a profile to join, vote, trade and submit</span>
            <button className="font-medium text-brand underline-offset-4 hover:underline" onClick={() => setProfileOpen(true)}>
              Create profile
            </button>
          </div>
        )}
      </header>

      <main id="main" className="mx-auto w-full max-w-[1600px] px-4 py-5 lg:px-6">
        <motion.div key={location.pathname} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
          {children}
        </motion.div>
      </main>

      {/* Mobile tab bar */}
      <nav className="topbar fixed inset-x-0 bottom-0 z-40 grid border-t border-border px-1 pb-[env(safe-area-inset-bottom)] md:hidden" style={{ gridTemplateColumns: `repeat(${NAV.length}, minmax(0, 1fr))` }} aria-label="Main">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) => cn("flex flex-col items-center gap-0.5 py-1.5 text-[10px] text-muted-foreground transition-colors duration-fast", isActive && !(n.to === "/projects" && location.pathname === "/projects/new") && "text-brand")}
          >
            <n.icon className="h-5 w-5" aria-hidden />
            {n.short ?? n.label}
          </NavLink>
        ))}
      </nav>
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
    </div>
  );
}
