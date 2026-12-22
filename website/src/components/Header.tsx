'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { ShoppingCart, Search, Menu, X, User, ClipboardList, ChevronDown } from 'lucide-react';
import { useAuth } from '@/components/FirebaseAuthProvider';
import { getUserCart, CartItem } from '@/lib/firestore';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';

export default function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, openAuthModal } = useAuth();

  const handleAuthNav = (e: React.MouseEvent, href: string) => {
    if (!user) {
      e.preventDefault();
      openAuthModal(() => router.push(href));
    }
  };
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [productsOpen, setProductsOpen] = useState(false);
  const [cartSnapshot, setCartSnapshot] = useState<{ userId: string; count: number } | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    // Real-time cart count — fixes "1 vs 2" mismatch
    const unsub = onSnapshot(collection(db, `users/${user.uid}/cart`), (snap) => {
      const total = snap.docs.reduce((sum, entry) => {
        const quantity = (entry.data() as { quantity?: unknown }).quantity;
        return sum + (typeof quantity === 'number' ? quantity : 0);
      }, 0);
      if (active) setCartSnapshot({ userId: user.uid, count: total });
    }, () => {
      // fallback to one-time fetch if snapshot fails (offline)
      getUserCart(user.uid)
        .then((items: CartItem[]) => {
          if (active) {
            setCartSnapshot({
              userId: user.uid,
              count: items.reduce((sum, item) => sum + (item.quantity || 0), 0),
            });
          }
        })
        .catch(() => {});
    });
    return () => {
      active = false;
      unsub();
    };
  }, [user]);
  const cartCount = user && cartSnapshot?.userId === user.uid ? cartSnapshot.count : 0;
  const isLanding = pathname === '/' || ['/about','/contact','/shipping','/returns','/faqs'].includes(pathname as string);

  const handleSearch = () => {
    if (searchQuery.trim()) {
      router.push(`/shop?search=${encodeURIComponent(searchQuery.trim())}`);
    } else {
      router.push('/shop');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSearch();
  };

  // LANDING THEME — purple #30247f (home + about/contact/help)
  if (isLanding) {
    return (
      <>
        <style>{`
          .rameswaram-header { position:relative; z-index:10; height:90px; background:#30247f; color:#fff; display:flex; align-items:center; padding:0 42px; gap:32px; flex-wrap:nowrap; min-width:0; }
          .rameswaram-logo { width:210px; height:128px; object-fit:contain; flex:0 0 auto; max-height:128px; margin:-14px 0; }
          .rameswaram-nav { align-items:center; gap:28px; margin-left:36px; flex-shrink:0; }
          .rameswaram-nav a { color:#fff; text-decoration:none; font-size:15px; font-weight:400; white-space:nowrap; }
          .rameswaram-nav a.active { color:#13b7dc; border-bottom:2px solid #13b7dc; padding-bottom:2px; }
          .product-dropdown a { color:#333 !important; font-size:13px !important; }
           .product-dropdown a:hover { color:#30247f !important; background:#f5f5f5 !important; }
           .rameswaram-search { align-items:center; margin-left:auto; flex:1 1 auto; min-width:0; max-width:420px; }
          .rameswaram-search input { flex:1 1 0; min-width:0; width:100%; max-width:300px; height:42px; border:none; border-radius:8px 0 0 8px; padding:0 16px; font-size:13px; color:#000; background:#fff; }
          .rameswaram-search button { flex:0 0 auto; height:42px; padding:0 16px; border:none; border-radius:0 8px 8px 0; background:#fff; color:#1a237e; display:flex; align-items:center; border-left:1px solid #e0e0e0; }
          .rameswaram-actions { align-items:center; gap:18px; margin-left:20px; flex-shrink:0; }
          .rameswaram-actions a { color:#fff; text-decoration:none; display:flex; flex-direction:column; align-items:center; font-size:11px; gap:2px; }
          @media (max-width:1200px){ .rameswaram-search input{max-width:260px;} .rameswaram-nav{gap:22px; margin-left:24px;} .rameswaram-header{gap:20px; padding:0 28px;} }
          @media (max-width:1024px){
            .rameswaram-header{height:64px; padding:0 12px 0 0; gap:12px;}
            .rameswaram-logo{width:180px; height:110px; margin:-23px 0 -23px -20px;}
          }
          @media (max-width:640px){
            .rameswaram-header{height:64px; padding:0 8px 0 0;}
            .rameswaram-logo{width:170px; height:104px; margin:-20px 0 -20px -16px;}
          }
        `}</style>
        <header className="rameswaram-header sticky top-0 z-40">
          <Link href="/" className="shrink-0">
            <Image src="/logo.png" alt="Rameswaram Dry Fish" width={210} height={128} className="rameswaram-logo" priority />
          </Link>
          <nav className="rameswaram-nav hidden lg:flex">
            <Link href="/" className={pathname === '/' ? 'active' : ''}>Home</Link>
            <div className="relative flex items-center gap-1 group/products" onMouseEnter={() => setProductsOpen(true)} onMouseLeave={() => setProductsOpen(false)}>
              <Link href="/shop" className={pathname.startsWith('/shop') ? 'active flex items-center gap-1' : 'flex items-center gap-1'}>Products <ChevronDown size={14} /></Link>
              {productsOpen && (
                <div className="absolute top-full left-0 pt-3 z-50 product-dropdown">
                  <div className="w-48 bg-white rounded-lg shadow-lg border border-gray-100 overflow-hidden py-2">
                    <Link href="/shop" onClick={() => setProductsOpen(false)} className="block px-4 py-2 text-[13px] text-gray-700 hover:bg-gray-50 hover:text-[#30247f]">All Products</Link>
                    <div className="border-t border-gray-100 my-1" />
                    <Link href="/shop?weight=100g" onClick={() => setProductsOpen(false)} className="block px-4 py-2 text-[13px] text-gray-700 hover:bg-gray-50">100g</Link>
                    <Link href="/shop?weight=250g" onClick={() => setProductsOpen(false)} className="block px-4 py-2 text-[13px] text-gray-700 hover:bg-gray-50">250g</Link>
                    <Link href="/shop?weight=500g" onClick={() => setProductsOpen(false)} className="block px-4 py-2 text-[13px] text-gray-700 hover:bg-gray-50">500g</Link>
                    <Link href="/shop?weight=1kg" onClick={() => setProductsOpen(false)} className="block px-4 py-2 text-[13px] text-gray-700 hover:bg-gray-50">1kg</Link>
                  </div>
                </div>
              )}
            </div>
            <Link href="/about" className={(pathname as string) === '/about' ? 'active' : ''}>About Us</Link>
            <Link href="/contact" className={(pathname as string) === '/contact' ? 'active' : ''}>Contact</Link>
          </nav>
          <div className="rameswaram-search hidden lg:flex">
            <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} onKeyDown={handleKeyDown} placeholder="Search dry fish products..." />
            <button onClick={handleSearch} aria-label="Search"><Search size={16} /></button>
          </div>
          <div className="rameswaram-actions hidden lg:flex">
            <Link href="/cart" onClick={(e) => handleAuthNav(e, '/cart')} className="relative flex flex-col items-center text-white hover:text-white/90">
              <div className="relative">
                <ShoppingCart size={22} />
                {cartCount > 0 && <span className="absolute -top-2 -right-2 bg-[#13b7dc] text-white text-[10px] leading-none px-1.5 py-0.5 rounded-full">{cartCount > 99 ? '99+' : cartCount}</span>}
              </div>
              <span className="text-[11px] mt-0.5">Cart</span>
            </Link>
            <Link href="/profile" onClick={(e) => handleAuthNav(e, '/profile')}><User size={20} /><span className="text-[11px]">Profile</span></Link>
            <Link href="/orders" onClick={(e) => handleAuthNav(e, '/orders')}><ClipboardList size={20} /><span className="text-[11px]">Orders</span></Link>
          </div>
          <div className="flex lg:hidden items-center gap-3 ml-auto">
            <Link href="/cart" onClick={(e) => handleAuthNav(e, '/cart')} className="relative text-white">
              <ShoppingCart size={22} />
              {cartCount > 0 && <span className="absolute -top-2 -right-2 bg-[#13b7dc] text-white text-[10px] leading-none px-1 py-0.5 rounded-full">{cartCount > 99 ? '99+' : cartCount}</span>}
            </Link>
            <Link href="/profile" onClick={(e) => handleAuthNav(e, '/profile')} className="text-white">
              <User size={22} />
            </Link>
            <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className="text-white" aria-label="Menu">
              {mobileMenuOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </header>
        {mobileMenuOpen && (
          <div className="lg:hidden bg-[#30247f] border-t border-white/10 px-4 py-4 space-y-3">
            <div className="flex">
              <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} onKeyDown={handleKeyDown} placeholder="Search dry fish products..." className="flex-1 px-4 h-10 rounded-l-lg text-[13px] text-[#1C1B1F] placeholder:text-gray-500 bg-white focus:outline-none" />
              <button onClick={handleSearch} className="bg-white px-4 rounded-r-lg border-l border-gray-200"><Search size={18} className="text-[#1A237E]" /></button>
            </div>
            <Link href="/" onClick={() => setMobileMenuOpen(false)} className="block text-white text-sm py-1">Home</Link>
            <Link href="/shop" onClick={() => setMobileMenuOpen(false)} className="block text-white text-sm py-1">Shop</Link>
            <Link href="/about" onClick={() => setMobileMenuOpen(false)} className="block text-white text-sm py-1">About Us</Link>
            <Link href="/contact" onClick={() => setMobileMenuOpen(false)} className="block text-white text-sm py-1">Contact</Link>
            <Link href="/cart" onClick={(e) => { handleAuthNav(e, '/cart'); setMobileMenuOpen(false); }} className="block text-white text-sm py-1">Cart</Link>
            <Link href="/orders" onClick={(e) => { handleAuthNav(e, '/orders'); setMobileMenuOpen(false); }} className="block text-white text-sm py-1">Orders</Link>
            <Link href="/profile" onClick={(e) => { handleAuthNav(e, '/profile'); setMobileMenuOpen(false); }} className="block text-white text-sm py-1">Profile</Link>
          </div>
        )}
      </>
    );
  }

  // INNER PAGES — Teal header — RESPONSIVE: 393px flexible search, >=768 larger
  return (
    <header className="sticky top-0 z-40">
      {/* Teal bar */}
      <div className="bg-[#0EA5C7] text-white">
        <div className="w-full max-w-[1400px] mx-auto h-[70px] md:h-[120px] flex items-center flex-nowrap px-[6px] md:px-4" style={{ boxSizing: 'border-box' }}>
          {/* Logo — 78×44 at 393 — desktop 130×75 */}
          <Link href="/" className="shrink-0 flex items-center md:ml-[45px]" style={{ flex: '0 0 auto' }}>
            <Image src="/logo-trimmed.png" alt="Rameswaram Dry Fish" width={371} height={192} className="object-contain w-[78px] h-[44px] md:w-[130px] md:h-[75px]" priority />
          </Link>

          {/* Search — FLEXIBLE at 393, desktop 700×58 */}
          <div className="flex min-w-0 mx-[5px] md:mx-[24px] md:max-w-[700px]" style={{ flex: '1 1 auto', minWidth: 0 }}>
            <div className="flex w-full">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Search dry fish products..."
                className="flex-1 min-w-0 px-2 md:px-6 rounded-l-xl text-[10px] md:text-[16px] text-[#1C1B1F] placeholder:text-gray-500 bg-white focus:outline-none h-[37px] md:h-[58px]"
              />
              <button onClick={handleSearch} className="bg-[#1A237E] flex items-center justify-center shrink-0 rounded-r-xl h-[37px] w-[37px] md:h-[58px] md:w-[65px]" style={{ flex: '0 0 auto' }}>
                <Search size={18} className="text-white md:w-[22px] md:h-[22px]" />
              </button>
            </div>
          </div>

          {/* Actions — 393px: CART|PROFILE|MENU icon-only 23px, >=768: CART|PROFILE|ORDERS with labels */}
          <div className="flex items-center shrink-0 gap-[4px] md:gap-5" style={{ flex: '0 0 auto' }}>
            <Link href="/cart" onClick={(e) => handleAuthNav(e, '/cart')} className="relative flex flex-col items-center justify-center text-white hover:text-white/90 leading-none">
              <div className="relative">
                <ShoppingCart className="text-white w-[23px] h-[23px] md:w-[32px] md:h-[32px] lg:w-[38px] lg:h-[38px]" />
                {cartCount > 0 && <span className="absolute -top-1.5 -right-1.5 bg-[#1A237E] text-white leading-none px-1 py-0.5 rounded-full text-[9px] md:text-[10px]">{cartCount > 99 ? '99+' : cartCount}</span>}
              </div>
              <span className="hidden md:block text-[11px] md:text-[16px] lg:text-[19px] mt-1">Cart</span>
            </Link>
            <Link href="/profile" onClick={(e) => handleAuthNav(e, '/profile')} className="flex flex-col items-center justify-center text-white hover:text-white/90 leading-none">
              <User className="text-white w-[23px] h-[23px] md:w-[32px] md:h-[32px] lg:w-[38px] lg:h-[38px]" />
              <span className="hidden md:block text-[11px] md:text-[16px] lg:text-[19px] mt-1">Profile</span>
            </Link>
            {/* Orders visible >=768, Menu visible <768 */}
            <Link href="/orders" onClick={(e) => handleAuthNav(e, '/orders')} className="hidden md:flex flex-col items-center justify-center text-white hover:text-white/90 leading-none">
              <ClipboardList className="text-white md:w-[32px] md:h-[32px] lg:w-[38px] lg:h-[38px]" />
              <span className="text-[11px] md:text-[16px] lg:text-[19px] mt-1">Orders</span>
            </Link>
            <button onClick={() => setMobileMenuOpen(!mobileMenuOpen)} className="flex md:hidden items-center justify-center text-white" aria-label="Menu">
              {mobileMenuOpen ? <X size={23} /> : <Menu size={23} />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile menu — only below 480px (hidden at target viewport) */}
      {mobileMenuOpen && (
        <div className="hidden max-[480px]:block bg-[#1A237E] px-4 py-3 space-y-2">
          <Link href="/" onClick={() => setMobileMenuOpen(false)} className="block text-white text-sm py-1">Home</Link>
          <Link href="/shop" onClick={() => setMobileMenuOpen(false)} className="block text-white text-sm py-1">Shop</Link>
          <Link href="/cart" onClick={(e) => { handleAuthNav(e, '/cart'); setMobileMenuOpen(false); }} className="block text-white text-sm py-1">Cart</Link>
          <Link href="/orders" onClick={(e) => { handleAuthNav(e, '/orders'); setMobileMenuOpen(false); }} className="block text-white text-sm py-1">Orders</Link>
          <Link href="/profile" onClick={(e) => { handleAuthNav(e, '/profile'); setMobileMenuOpen(false); }} className="block text-white text-sm py-1">Profile</Link>
        </div>
      )}
    </header>
  );
}
