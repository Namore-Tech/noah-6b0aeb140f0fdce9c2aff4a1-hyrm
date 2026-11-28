import { useMemo } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-wallets';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import { SOLANA_RPC_URL } from '@/lib/config';
import { DataProvider } from '@/lib/data/DataProvider';
import { AppShell } from '@/components/bp/AppShell';
import NotFound from './pages/NotFound';
import Index from './pages/Index';
import Projects from './pages/Projects';
import ProjectDetail from './pages/ProjectDetail';
import NewProject from './pages/NewProject';
import ProfilePage from './pages/Profile';
import Agents from './pages/Agents';
import Ledger from './pages/Ledger';

import '@solana/wallet-adapter-react-ui/styles.css';

const App = () => {
    // Devnet. VITE_REACT_APP_SOLANA_RPC_URL overrides the public devnet endpoint.
    const endpoint = SOLANA_RPC_URL;

    // Phantom is listed explicitly; other Wallet Standard wallets (Solflare, Backpack…) are auto-detected.
    const wallets = useMemo(() => [new PhantomWalletAdapter()], []);

    return (
        <ConnectionProvider endpoint={endpoint}>
            <WalletProvider wallets={wallets} autoConnect>
                <WalletModalProvider>
                    <DataProvider>
                        <TooltipProvider delayDuration={200}>
                            <AppShell>
                                <Routes>
                                    <Route path="/" element={<Index />} />
                                    <Route path="/projects" element={<Projects />} />
                                    <Route path="/projects/new" element={<NewProject />} />
                                    <Route path="/projects/:id" element={<ProjectDetail />} />
                                    <Route path="/profiles/:id" element={<ProfilePage />} />
                                    <Route path="/agents" element={<Agents />} />
                                    <Route path="/ledger" element={<Ledger />} />
                                    <Route path="*" element={<NotFound />} />
                                </Routes>
                            </AppShell>
                        </TooltipProvider>
                        <Toaster />
                    </DataProvider>
                </WalletModalProvider>
            </WalletProvider>
        </ConnectionProvider>
    );
};

export default App;
