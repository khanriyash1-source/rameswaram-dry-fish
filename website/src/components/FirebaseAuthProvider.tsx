// src/components/FirebaseAuthProvider.tsx
'use client';

import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { User, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut as fbSignOut } from 'firebase/auth';
import { auth, googleProvider } from '@/lib/firebase';
import { ensureUserProfile } from '@/lib/firestore';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  openAuthModal: (onSuccess?: () => void) => void;
  closeAuthModal: () => void;
  showAuthModal: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function authErrorDetails(error: unknown): { code: string; message: string } {
  if (typeof error !== 'object' || error === null) return { code: '', message: '' };
  const record = error as Record<string, unknown>;
  return {
    code: typeof record.code === 'string' ? record.code : '',
    message: typeof record.message === 'string' ? record.message : '',
  };
}

export function FirebaseAuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authing, setAuthing] = useState(false);
  const pendingRef = useRef<(() => void) | null>(null);
  const showModalRef = useRef(false);
  const activeUidRef = useRef<string | null>(null);

  useEffect(() => {
    pendingRef.current = pendingAction;
  }, [pendingAction]);
  useEffect(() => {
    showModalRef.current = showAuthModal;
  }, [showAuthModal]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      activeUidRef.current = currentUser?.uid ?? null;
      setUser(currentUser);
      setLoading(false);
      if (currentUser) {
        ensureUserProfile(currentUser).catch((error) => {
          if (activeUidRef.current === currentUser.uid) {
            console.error('Failed to initialize user profile:', error);
          }
        });
      }
      if (currentUser && showModalRef.current) {
        setShowAuthModal(false);
        const cb = pendingRef.current;
        if (cb) {
          pendingRef.current = null;
          setPendingAction(null);
          setTimeout(() => cb(), 300);
        }
      }
    });
    return () => {
      activeUidRef.current = null;
      unsubscribe();
    };
  }, []);

  const openAuthModal = useCallback((onSuccess?: () => void) => {
    if (onSuccess) setPendingAction(() => onSuccess);
    setAuthError(null);
    setShowAuthModal(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setShowAuthModal(false);
    setPendingAction(null);
    setAuthError(null);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setAuthing(true);
    try {
      await signInWithPopup(auth, googleProvider);
      // onAuthStateChanged will close modal and run pendingAction
    } catch (err: unknown) {
      const { code, message: msg } = authErrorDetails(err);
      if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain') || msg.includes('This domain')) {
        setAuthError('This domain is not authorized for Google sign-in. Add rameswaramdryfish.com to Firebase Console → Authentication → Settings → Authorized domains.');
      } else if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
        setAuthError('Google sign-in is not enabled. Enable it in Firebase Console → Authentication → Sign-in method → Google.');
      } else if (code === 'auth/network-request-failed') {
        setAuthError('Network error. Please check your connection and try again.');
      } else if (code === 'auth/popup-blocked' || (code === 'auth/popup-closed-by-user' && msg.includes('blocked'))) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectError: unknown) {
          setAuthError(authErrorDetails(redirectError).message || 'Popup blocked. Please allow popups.');
        }
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError(null);
      } else {
        setAuthError(msg || 'Failed to sign in');
      }
    } finally {
      setAuthing(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await fbSignOut(auth);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, signInWithGoogle, signOut, openAuthModal, closeAuthModal, showAuthModal }}>
      {children}
      {showAuthModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={closeAuthModal} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-[400px] p-6 animate-in">
            <button onClick={closeAuthModal} className="absolute top-3 right-3 w-8 h-8 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-500">
              ✕
            </button>
            <div className="text-center mb-6">
              <div className="w-12 h-12 rounded-full bg-[#EAF6FB] flex items-center justify-center mx-auto mb-3">
                <span className="text-xl">🔒</span>
              </div>
              <h2 className="text-xl font-bold text-[#1C1B1F]">Sign in required</h2>
              <p className="text-sm text-gray-500 mt-1">Please sign in with Google to continue</p>
            </div>
            {authError && <p className="text-sm text-red-600 bg-red-50 rounded-lg p-3 mb-4">{authError}</p>}
            <button
              onClick={signInWithGoogle}
              disabled={authing}
              className="w-full h-12 bg-white border border-gray-200 hover:bg-gray-50 rounded-xl flex items-center justify-center gap-3 font-semibold text-[#1C1B1F] disabled:opacity-50"
            >
              {authing ? (
                <span className="w-5 h-5 border-2 border-gray-300 border-t-[#1A237E] rounded-full animate-spin" />
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                </svg>
              )}
              {authing ? 'Signing in...' : 'Continue with Google'}
            </button>
            <p className="text-[11px] text-gray-400 text-center mt-3">Secure authentication via Firebase</p>
          </div>
        </div>
      )}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within a FirebaseAuthProvider');
  }
  return context;
};
