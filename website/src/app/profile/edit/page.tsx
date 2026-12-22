'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/FirebaseAuthProvider';
import { ensureUserProfile, updateUserProfile } from '@/lib/firestore';
import { storage } from '@/lib/firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { Camera, Save, ArrowLeft } from 'lucide-react';
import Link from 'next/link';

export default function EditProfilePage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;
    const loadProfile = async () => {
      try {
        const p = await ensureUserProfile(user);
        if (cancelled) return;
        setName(p.name || '');
        setPhone(p.phone || '');
        setPreview(p.avatar || user.photoURL || '');
        setError(null);
      } catch (err) {
        if (cancelled) return;
        console.error('Failed to load profile:', err);
        setError('Failed to load your profile. Please check your connection and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadProfile();
    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setAvatarFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const handleSave = async () => {
    if (!user) return;
    setSaving(true);
    setError(null);
    try {
      await ensureUserProfile(user);
      const updates: { name: string; phone: string; avatar?: string } = { name, phone };
      if (avatarFile) {
        const r = ref(storage, `users/${user.uid}/avatar`);
        await uploadBytes(r, avatarFile);
        updates.avatar = await getDownloadURL(r);
      }
      await updateUserProfile(user.uid, updates);
      router.push('/profile');
    } catch (err) {
      console.error('Failed to save profile', err);
      setError('Failed to save your profile. Please check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || (user && loading)) {
    return <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[#0EA5C7]" /></div>;
  }
  if (!user) {
    return <div className="text-center py-24">Please sign in</div>;
  }

  return (
    <div className="min-h-screen bg-[#0EA5C7] pb-10">
      <div className="max-w-[480px] mx-auto">
        <div className="flex items-center gap-3 px-4 py-4 text-white">
          <Link href="/profile" className="w-9 h-9 rounded-full bg-black/20 flex items-center justify-center">
            <ArrowLeft size={18} />
          </Link>
          <h1 className="text-lg font-bold">Edit Profile</h1>
        </div>
        <div className="bg-white rounded-t-[30px] min-h-[600px] p-6 pt-8">
          {error && (
            <p role="alert" className="mb-6 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="flex flex-col items-center">
            <label className="relative w-[100px] h-[100px] rounded-full bg-gradient-to-b from-[#0EA5C7] to-[#7ED6DF] flex items-center justify-center cursor-pointer overflow-hidden">
              {preview ? (
                <img src={preview} alt="avatar" className="w-full h-full object-cover" />
              ) : (
                <span className="text-3xl text-white">👤</span>
              )}
              <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
              <span className="absolute bottom-1 right-1 w-7 h-7 rounded-full bg-black/50 flex items-center justify-center">
                <Camera size={14} className="text-white" />
              </span>
            </label>
            <p className="text-xs text-gray-400 mt-2">Tap to change photo</p>
          </div>

          <div className="space-y-4 mt-8">
            <div>
              <label className="text-sm font-medium text-gray-700">Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" className="mt-1 w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#0EA5C7]" />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700">Phone</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" className="mt-1 w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#0EA5C7]" />
            </div>
            <div>
              <label className="text-sm font-medium text-gray-700">Email</label>
              <input value={user.email || ''} disabled className="mt-1 w-full border border-gray-100 bg-gray-50 rounded-xl px-4 py-3 text-sm text-gray-500" />
              <p className="text-[11px] text-gray-400 mt-1">Email cannot be changed</p>
            </div>
          </div>

          <button onClick={handleSave} disabled={saving} className="w-full mt-8 h-[50px] bg-white border border-[#0EA5C7] text-[#0EA5C7] font-bold rounded-xl flex items-center justify-center gap-2 disabled:opacity-50">
            {saving ? <span className="w-5 h-5 border-2 border-[#0EA5C7] border-t-transparent rounded-full animate-spin" /> : <><Save size={18} /> Save Changes</>}
          </button>
        </div>
      </div>
    </div>
  );
}
