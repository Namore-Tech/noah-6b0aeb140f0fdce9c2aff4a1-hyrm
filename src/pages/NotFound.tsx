import { useLocation } from 'react-router-dom';
import { useEffect } from 'react';

const NotFound = () => {
    const location = useLocation();

    useEffect(() => {
        console.error('404 Error: User attempted to access non-existent route:', location.pathname);
    }, [location.pathname]);

    return (
        <div className="flex min-h-[60vh] items-center justify-center">
            <div className="text-center">
                <p className="mb-2 font-mono text-sm text-muted-foreground">404</p>
                <h1 className="mb-2 text-2xl font-medium">This page doesn't exist</h1>
                <p className="mb-6 text-muted-foreground">Check the address, or go back to your overview</p>
                <a href="/" className="text-sm font-medium text-brand underline-offset-4 hover:underline">
                    Go to overview
                </a>
            </div>
        </div>
    );
};

export default NotFound;
