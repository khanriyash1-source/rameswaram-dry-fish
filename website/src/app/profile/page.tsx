'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/components/FirebaseAuthProvider';
import {
  ensureUserProfile,
  getUserProfile,
  updateUserProfile,
  getUserAddresses,
  addOrUpdateAddress,
  deleteAddress,
  getUserOrders,
  UserProfile,
  Address,
} from '@/lib/firestore';
import { Mail, Phone, Plus, Pencil, Trash2, Save, User, LogOut } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

export default function ProfilePage() {
  const { user, loading: authLoading, openAuthModal, signOut } = useAuth();
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [ordersCount, setOrdersCount] = useState(0);
  const [totalSpent, setTotalSpent] = useState(0);

  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddress, setEditingAddress] = useState<Address | null>(null);
  const [addressForm, setAddressForm] = useState({
    name: '', phone: '', street: '', city: '', state: '', pincode: '', label: '',
  });
  const [brokenAvatar, setBrokenAvatar] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;
    const fetchData = async () => {
      try {
        await ensureUserProfile(user);
        const [p, a, orders] = await Promise.all([
          getUserProfile(user.uid),
          getUserAddresses(user.uid),
          getUserOrders(user.uid),
        ]);
        if (cancelled) return;
        setProfile(p);
        setAddresses(a);
        setOrdersCount(orders.length);
        setTotalSpent(orders.reduce((s, o) => s + (o.total || 0), 0));
        if (p) {
          setName(p.name);
          setPhone(p.phone || '');
          localStorage.setItem('isTamilLanguage', String(!!p.isTamilLanguage));
        } else {
          // keep existing localStorage value as-is
        }
        setProfileError(null);
      } catch (err) {
        if (cancelled) return;
        console.error('Failed to load profile:', err);
        setProfileError('Failed to load your profile. Please check your connection and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchData();
    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  const handleSaveProfile = async () => {
    if (!user) return;
    setSaving(true);
    setProfileError(null);
    try {
      const currentProfile = await ensureUserProfile(user);
      await updateUserProfile(user.uid, { name, phone });
      setProfile({ ...currentProfile, name, phone });
      setEditing(false);
    } catch (err) {
      console.error('Failed to update profile:', err);
      setProfileError('Failed to save your profile. Please check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    await signOut();
    router.push('/');
  };

  const resetAddressForm = (addr?: Address) => {
    if (addr) {
      setAddressForm({
        name: addr.name, phone: addr.phone, street: addr.street,
        city: addr.city, state: addr.state, pincode: addr.pincode, label: addr.label || '',
      });
      setEditingAddress(addr);
    } else {
      setAddressForm({ name: '', phone: '', street: '', city: '', state: '', pincode: '', label: '' });
      setEditingAddress(null);
    }
  };

  const handleSaveAddress = async () => {
    if (!user) return;
    try {
      const addr: Address = {
        id: editingAddress?.id || '',
        ...addressForm,
        isDefault: editingAddress?.isDefault || (!editingAddress && addresses.length === 0),
      };
      const saved = await addOrUpdateAddress(user.uid, addr);
      if (editingAddress) {
        setAddresses((prev) => prev.map((a) => (a.id === saved.id ? saved : a)));
      } else {
        setAddresses((prev) => [...prev, saved]);
      }
      setShowAddressForm(false);
      setEditingAddress(null);
    } catch (err) {
      console.error('Failed to save address:', err);
    }
  };

  const handleDeleteAddress = async (addressId: string) => {
    if (!user) return;
    try {
      await deleteAddress(user.uid, addressId);
      setAddresses((prev) => prev.filter((a) => a.id !== addressId));
    } catch (err) {
      console.error('Failed to delete address:', err);
    }
  };

  const toRupees = (paise: number) => {
    const rupees = paise / 100;
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: rupees % 1 === 0 ? 0 : 2 }).format(rupees);
  };

  const rawAvatar = profile?.avatar || user?.photoURL || '';
  const avatar = rawAvatar && (rawAvatar.startsWith('http') || rawAvatar.startsWith('/') || rawAvatar.startsWith('data:') || rawAvatar.startsWith('blob:')) ? rawAvatar : '';

  if (authLoading || (user && loading)) {
    return (
      <div className="flex justify-center py-16">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-[#0EA5C7]" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <User size={64} className="text-gray-400 mb-4" />
        <h1 className="text-2xl font-bold mb-2">Sign In Required</h1>
        <p className="text-gray-500 mb-6">Please sign in with Google to view your profile.</p>
        <button
          onClick={() => openAuthModal()}
          className="bg-white border border-gray-200 hover:bg-gray-50 font-semibold py-3 px-8 rounded-full flex items-center gap-3"
        >
          <svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" /><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" /></svg>
          Continue with Google
        </button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F5F5] pb-8">
      <div className="bg-[#0EA5C7] pt-6 pb-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <h1 className="text-white text-xl font-bold text-center">Profile</h1>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 -mt-10">
        {profileError && (
          <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-600">
            {profileError}
          </div>
        )}
        {/* Profile Card */}
        <div className="bg-white rounded-2xl shadow-md p-6 text-center">
          <div className="relative w-20 h-20 mx-auto rounded-full bg-gradient-to-b from-[#0EA5C7] to-[#7ED6DF] flex items-center justify-center overflow-hidden">
            {avatar && brokenAvatar !== avatar ? (
              <img src={avatar} alt="avatar" className="w-full h-full object-cover" onError={() => setBrokenAvatar(avatar)} />
            ) : (
              <User size={40} className="text-white" />
            )}
          </div>
          <h2 className="text-xl font-bold text-[#1A237E] mt-3">{profile?.name || user.displayName || 'User'}</h2>
          <p className="text-sm text-gray-500">{profile?.phone || user.phoneNumber || ''}</p>
          <p className="text-sm text-gray-500">{user.email}</p>
          <Link href="/profile/edit" className="inline-flex items-center gap-1 mt-4 px-5 py-2 rounded-full border border-[#0EA5C7] text-[#0EA5C7] text-sm font-semibold hover:bg-[#EAF6FB]">
            <Pencil size={14} /> Edit Profile
          </Link>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 gap-4 mt-4">
          <div className="bg-[#0EA5C7] rounded-2xl p-5 text-center text-white">
            <p className="text-2xl font-bold">{ordersCount}</p>
            <p className="text-sm opacity-80">Orders</p>
          </div>
          <div className="bg-[#0EA5C7] rounded-2xl p-5 text-center text-white">
            <p className="text-2xl font-bold">{toRupees(totalSpent)}</p>
            <p className="text-sm opacity-80">Spent</p>
          </div>
        </div>

        {/* Personal Info */}
        <div className="bg-white rounded-xl shadow-sm p-6 mt-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold">Personal Information</h3>
            <button onClick={() => (editing ? handleSaveProfile() : setEditing(true))} disabled={saving} className="text-[#0EA5C7] text-sm font-semibold flex items-center gap-1">
              {editing ? (saving ? 'Saving...' : <><Save size={16} /> Save</>) : <><Pencil size={16} /> Edit</>}
            </button>
          </div>
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <User size={18} className="text-gray-400" />
              {editing ? (
                <input value={name} onChange={(e) => setName(e.target.value)} className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#0EA5C7]" />
              ) : (
                <span className="text-sm">{profile?.name || 'Not set'}</span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Mail size={18} className="text-gray-400" />
              <span className="text-sm">{user.email}</span>
            </div>
            <div className="flex items-center gap-3">
              <Phone size={18} className="text-gray-400" />
              {editing ? (
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#0EA5C7]" />
              ) : (
                <span className="text-sm">{profile?.phone || 'Not set'}</span>
              )}
            </div>
          </div>
          {editing && (
            <button onClick={() => { setEditing(false); setName(profile?.name || ''); setPhone(profile?.phone || ''); }} className="mt-3 text-sm text-gray-500">Cancel</button>
          )}
        </div>

        {/* Addresses */}
        <div className="bg-white rounded-xl shadow-sm p-6 mt-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold">Addresses</h3>
            <button onClick={() => { resetAddressForm(); setShowAddressForm(true); }} className="text-[#0EA5C7] text-sm font-semibold flex items-center gap-1">
              <Plus size={16} /> Add Address
            </button>
          </div>
          {showAddressForm && (
            <div className="border border-gray-200 rounded-xl p-4 mb-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input placeholder="Full Name" value={addressForm.name} onChange={(e) => setAddressForm({ ...addressForm, name: e.target.value })} className="border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <input placeholder="Phone" value={addressForm.phone} onChange={(e) => setAddressForm({ ...addressForm, phone: e.target.value })} className="border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <input placeholder="Street / Area" value={addressForm.street} onChange={(e) => setAddressForm({ ...addressForm, street: e.target.value })} className="md:col-span-2 border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <input placeholder="City" value={addressForm.city} onChange={(e) => setAddressForm({ ...addressForm, city: e.target.value })} className="border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <input placeholder="State" value={addressForm.state} onChange={(e) => setAddressForm({ ...addressForm, state: e.target.value })} className="border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <input placeholder="Pincode" value={addressForm.pincode} onChange={(e) => setAddressForm({ ...addressForm, pincode: e.target.value })} className="border border-gray-200 rounded-lg px-3 py-2 text-sm" />
                <input placeholder="Label (Home/Work)" value={addressForm.label} onChange={(e) => setAddressForm({ ...addressForm, label: e.target.value })} className="border border-gray-200 rounded-lg px-3 py-2 text-sm" />
              </div>
              <div className="flex gap-2">
                <button onClick={handleSaveAddress} className="bg-[#0EA5C7] text-white px-6 py-2 rounded-full text-sm font-semibold">Save</button>
                <button onClick={() => setShowAddressForm(false)} className="text-gray-500 px-4 py-2 text-sm">Cancel</button>
              </div>
            </div>
          )}
          {addresses.length === 0 && !showAddressForm ? (
            <p className="text-center text-gray-500 py-4 text-sm">No addresses saved yet.</p>
          ) : (
            <div className="space-y-3">
              {addresses.map((addr, idx) => (
                <div key={addr.id || `addr-${addr.street}-${addr.pincode}-${idx}`} className="border border-gray-200 rounded-xl p-4 flex justify-between">
                  <div>
                    <p className="font-semibold text-sm">{addr.name} {addr.label && <span className="text-xs bg-[#EAF6FB] text-[#0EA5C7] px-2 py-0.5 rounded-full ml-2">{addr.label}</span>}</p>
                    <p className="text-sm text-gray-500 mt-1">{addr.street}, {addr.city}, {addr.state} - {addr.pincode}</p>
                    <p className="text-sm text-gray-500">{addr.phone}</p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => { resetAddressForm(addr); setShowAddressForm(true); }} className="text-[#0EA5C7]"><Pencil size={16} /></button>
                    <button onClick={() => handleDeleteAddress(addr.id)} className="text-red-500"><Trash2 size={16} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Logout */}
        <button onClick={handleLogout} className="w-full mt-4 bg-white rounded-xl shadow-sm p-4 flex items-center justify-center gap-2 text-red-500 font-semibold hover:bg-red-50">
          <LogOut size={18} /> Logout
        </button>
      </div>
    </div>
  );
}
