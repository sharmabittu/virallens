'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { clearAuth, getUser, type AuthUser } from '@/lib/auth';

export default function Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    setUser(getUser());
  }, []);

  function logout() {
    clearAuth();
    router.push('/login');
  }

  return (
    <nav className="border-b border-gray-800 bg-gray-900/50 backdrop-blur-sm">
      <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between">
        <div className="flex items-center gap-6">
          <Link href="/documents" className="font-semibold text-white text-sm">
            ViralLens
          </Link>
          <div className="flex gap-1">
            <NavLink href="/documents" active={pathname === '/documents'}>
              Documents
            </NavLink>
            <NavLink href="/chat" active={pathname === '/chat'}>
              Chat
            </NavLink>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {user && <span className="text-xs text-gray-500 hidden sm:block">{user.email}</span>}
          <button
            onClick={logout}
            className="text-xs text-gray-400 hover:text-white transition-colors px-2 py-1 rounded"
          >
            Sign out
          </button>
        </div>
      </div>
    </nav>
  );
}

function NavLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={`px-3 py-1 rounded text-sm transition-colors ${
        active
          ? 'bg-gray-800 text-white'
          : 'text-gray-400 hover:text-white hover:bg-gray-800/50'
      }`}
    >
      {children}
    </Link>
  );
}
