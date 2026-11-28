import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { LayoutDashboard, Compass, Radio, Plus, Bot, ScrollText, UserRound, KeyRound, FlaskConical, RotateCcw, Loader2, Sun, Moon, Info } from "lucide-react";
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
  { to: "/projects/new", label: "Publish", icon: Plus },
  { to: "/agents", label: "Agents", icon: Bot },
  { to: "/ledger", label: "Ledger", icon: ScrollText },
];

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5 rounded-xl" aria-label="BuildProof home">
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden className="shrink-0">
        <rect x="1" y="1" width="30" height="30" rx="9" fill="hsl(var(--foreground))" />
        <rect x="8" y="9" width="16" height="3" rx="1.5" fill="hsl(var(--background))" />
        <rect x="8" y="14.5" width="11" height="3" rx="1.5" fill="hsl(var(--brand))" />
        <rect x="8" y="20" width="6" height="3" rx="1.5" fill="hsl(var(--background) / 0.55)" />
      </svg>
      {!compact && <span className="text-[17px] font-semibold tracking-tight">BuildProof</span>}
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
          <Sun className={cn("absolute h-[18px] w-[18px] transition-all duration-slow ease-smooth", dark ? "-rotate-90 scale-0 opacity-0" : "rotate-0 scale-100 opacity-100")} />
          <Moon className={cn("absolute h-[18px] w-[18px] transition-all duration-slow ease-smooth", dark ? "rotate-0 scale-100 opacity-100" : "rotate-90 scale-0 opacity-0")} />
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
            <Button variant="ghost" size="sm" className="h-9 gap-1.5 text-pulse hover:text-pulse" aria-label="Demo persona">
              {persona ? <PersonAvatar profile={persona} size={22} link={false} className="ring-0" /> : <FlaskConical className="h-4 w-4" />}
              <span className="hidden sm:inline">{persona ? persona.displayName.replace(" (demo)", "") : "Demo"}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Act as a demo persona. Data stays in this browser.</DropdownMenuLabel>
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
    <div className="min-h-screen md:pl-[76px] xl:pl-[236px]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground">
        Skip to content
      </a>

      {/* Sidebar: icon rail on tablet, labelled on wide screens */}
      <aside className="glass fixed inset-y-3 left-3 z-40 hidden w-[60px] flex-col items-center rounded-2xl py-4 md:flex xl:w-[220px] xl:items-stretch xl:px-3">
        <div className="xl:px-2">
          <span className="xl:hidden">
            <Logo compact />
          </span>
          <span className="hidden xl:block">
            <Logo />
          </span>
        </div>
        <nav className="mt-8 flex flex-col gap-1" aria-label="Main">
          {NAV.map((n) => (
            <Tooltip key={n.to}>
              <TooltipTrigger asChild>
                <div>
                <NavLink
                  to={n.to}
                  end={n.end}
                  className={({ isActive }) =>
                    cn(
                      "relative flex h-10 items-center gap-3 rounded-xl px-2.5 text-sm text-muted-foreground transition-colors duration-fast ease-smooth hover:bg-foreground/[0.05] hover:text-foreground xl:px-3",
                      isActive && "bg-foreground/[0.07] font-medium text-foreground",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <n.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
                      <span className="sr-only xl:not-sr-only">{n.label}</span>
                      {isActive && <span className="absolute -left-[13px] top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-brand" aria-hidden />}
                    </>
                  )}
                </NavLink>
                </div>
              </TooltipTrigger>
              <TooltipContent side="right" className="xl:hidden">
                {n.label}
              </TooltipContent>
            </Tooltip>
          ))}
        </nav>
        <div className="mt-auto flex flex-col items-center gap-2 text-[11px] text-muted-foreground xl:items-start xl:px-2">
          <span className="chip" title={`Solana ${SOLANA_CLUSTER}`}>
            <span className="h-1.5 w-1.5 rounded-full bg-chain" aria-hidden />
            <span className="hidden xl:inline">Solana {SOLANA_CLUSTER}</span>
          </span>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col pb-24 md:pb-0">
        <header className="sticky top-0 z-30 px-3 pt-3 md:px-6">
          <div className="glass flex h-14 items-center justify-between gap-3 rounded-2xl pl-3 pr-2 md:pl-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="md:hidden">
                <Logo compact />
              </span>
              {mode === "demo" ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="chip cursor-default border border-dashed border-pulse/40 bg-pulse/[0.08] text-pulse">
                      <FlaskConical className="h-3 w-3" aria-hidden />
                      <span className="hidden sm:inline">Demo data</span>
                      <span className="sr-only sm:hidden">Demo data</span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-[260px]">Sample people and projects marked “Demo”, saved in this browser. Set VITE_API_URL to use the shared backend.</TooltipContent>
                </Tooltip>
              ) : (
                <span className="chip hidden sm:inline-flex">
                  <span className="h-1.5 w-1.5 rounded-full bg-ok" aria-hidden /> Live
                </span>
              )}
            </div>
            <SessionControls />
          </div>
          {error && (
            <div role="alert" className="mt-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive">
              Can't load data: {error}
            </div>
          )}
          {needsProfile && location.pathname !== "/" && (
            <div className="glass mt-2 flex flex-wrap items-center gap-2 rounded-xl px-4 py-2 text-sm">
              <Info className="h-4 w-4 text-muted-foreground" aria-hidden />
              <span className="text-muted-foreground">Create a profile to join, vote and submit.</span>
              <button className="font-medium underline-offset-4 hover:underline" onClick={() => setProfileOpen(true)}>
                Create profile
              </button>
            </div>
          )}
        </header>

        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-8">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              initial={reduce ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.2, ease: [0.22, 0.8, 0.24, 1] }}
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile: floating glass tab bar */}
      <nav className="glass-strong fixed inset-x-3 bottom-3 z-40 grid grid-cols-6 rounded-2xl p-1 md:hidden" aria-label="Main">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) => cn("flex flex-col items-center gap-0.5 rounded-xl py-2 text-[11px] text-muted-foreground transition-colors duration-fast", isActive && "bg-foreground/[0.07] text-foreground")}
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
