'use client';
import Link from 'next/link';
import { Mail, Phone } from 'lucide-react';
import { usePathname } from 'next/navigation';

export default function Footer() {
  const pathname = usePathname();
  const isLanding = pathname === '/' || ['/about','/contact','/shipping','/returns','/faqs'].includes(pathname as string);
  // LANDING footer — purple #30247f (home + about/contact/help)
  if (isLanding) {
    return (
      <>
        <style>{`
          .rameswaram-footer { background:#30247f; color:#fff; padding:38px 5% 42px; display:block; text-align:center; box-sizing:border-box; max-width:100%; overflow:hidden; }
          .rameswaram-footer .footer-grid { display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:35px; justify-items:center; text-align:center; box-sizing:border-box; max-width:100%; }
          .rameswaram-footer > div.footer-grid > div { min-width:0; }
          .rameswaram-footer .copyright { text-align:center; font-size:12px; opacity:.7; margin-top:32px; padding-top:16px; border-top:1px solid rgba(255,255,255,.15); box-sizing:border-box; }
          .rameswaram-footer h3 { margin:0 0 16px; font-size:16px; font-weight:700; text-align:center; line-height:1.3; }
          .rameswaram-footer a { display:block; color:#fff; text-decoration:none; font-size:14px; margin:2px 0; opacity:.9; text-align:center; overflow-wrap:anywhere; word-break:break-word; max-width:100%; line-height:1.3; box-sizing:border-box; }
          .rameswaram-footer .contact { text-align:center; min-width:0; }
          .rameswaram-footer .contact a { overflow-wrap:normal; word-break:normal; max-width:100%; display:block; text-align:center; white-space:normal; }
          .rameswaram-footer .contact a[href^="mailto"] { font-size:7px; white-space:nowrap; overflow:hidden; text-overflow:clip; letter-spacing:-0.2px; }
          .rameswaram-footer .social { display:flex; gap:5px; margin-top:5px; justify-content:center; flex-wrap:wrap; max-width:100%; box-sizing:border-box; }
          .rameswaram-footer .social a { width:18px; height:18px; border-radius:50%; display:flex; align-items:center; justify-content:center; overflow:hidden; box-sizing:border-box; }
          @media (max-width:1024px){
            .rameswaram-footer{padding:14px 6px 10px;}
            .rameswaram-footer .footer-grid{grid-template-columns:repeat(4, minmax(0, 1fr)); gap:6px; transform:translateX(-8px);}
            .rameswaram-footer h3{font-size:10px; margin-bottom:4px; line-height:1.3;}
            .rameswaram-footer a{font-size:8px; margin:2px 0; line-height:1.3;}
            .rameswaram-footer .contact{font-size:8px; min-width:0;}
            .rameswaram-footer .contact a[href^="mailto"]{font-size:7px; letter-spacing:-0.2px;}
            .rameswaram-footer .social{justify-content:center; gap:5px; margin-top:5px; flex-wrap:wrap; max-width:100%;}
            .rameswaram-footer .social a{width:18px; height:18px; border-radius:50%;}
            .rameswaram-footer .social svg{width:9px; height:9px;}
            .rameswaram-footer .copyright{font-size:8px; margin-top:6px; padding-top:6px;}
          }
          @media (max-width:768px){
            .rameswaram-footer{padding:14px 6px 10px;}
            .rameswaram-footer .footer-grid{grid-template-columns:repeat(4, minmax(0, 1fr)); gap:6px; transform:translateX(-8px);}
            .rameswaram-footer h3{font-size:10px; margin-bottom:4px; line-height:1.3;}
            .rameswaram-footer a{font-size:8px; margin:2px 0; line-height:1.3;}
            .rameswaram-footer .contact{font-size:8px; min-width:0;}
            .rameswaram-footer .contact a[href^="mailto"]{font-size:7px; letter-spacing:-0.2px;}
            .rameswaram-footer .social{justify-content:center; gap:5px; margin-top:5px; flex-wrap:wrap; max-width:100%;}
            .rameswaram-footer .social a{width:18px; height:18px; border-radius:50%;}
            .rameswaram-footer .social svg{width:9px; height:9px;}
            .rameswaram-footer .copyright{font-size:8px; margin-top:6px; padding-top:6px;}
          }
        `}</style>
        <footer className="rameswaram-footer">
          <div className="footer-grid">
          <div>
            <h3>SHOP</h3>
            <Link href="/">Home</Link>
            <Link href="/shop">Products</Link>
            <Link href="/about">About Us</Link>
            <Link href="/contact">Contact</Link>
          </div>
          <div className="block md:hidden">
            <h3>ABOUT US</h3>
            <Link href="/about#our-story">Our Story</Link>
            <Link href="/about#quality">Quality Process</Link>
            <Link href="/about#why-choose-us">Why Choose Us</Link>
          </div>

          <div className="help-col">
            <h3>HELP & INFO</h3>
            <Link href="/shipping">Shipping & Delivery</Link>
            <Link href="/returns">Return & Refund</Link>
            <Link href="/faqs">FAQs</Link>
          </div>

          <div className="contact">
            <h3>CONTACT US</h3>
            <a href="tel:+919840443055">+91 98404 43055</a>
            <a href="mailto:nama@rameswaram.com">nama@rameswaram.com</a>
            <div className="social">
              <a href="#" aria-label="Facebook"><svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><path d="M14 8h3V3h-3c-2.7 0-4 1.3-4 4v2H7v5h3v5h5v-5h3l1-5h-4V7c0-.6.4-1 1-1z"/></svg></a>
              <a href="#" aria-label="Instagram" style={{background:'linear-gradient(135deg,#833ab4,#fcb045)'}}><svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="5"/><circle cx="17.5" cy="6.5" r="1.5" fill="#fff" stroke="none"/></svg></a>
              <a href="https://wa.me/919840443055" aria-label="WhatsApp" style={{background:'#25D366'}}><svg width="9" height="9" viewBox="0 0 24 24" fill="#fff"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18a8 8 0 0 1-4.1-1.1l-.3-.2-3 1 .8-2.9-.2-.3A8 8 0 1 1 12 20zm4.6-6.1c-.3-.1-1.6-.8-1.9-.9s-.4-.1-.6.1-.7.9-.8 1-.3.2-.5.1a6.5 6.5 0 0 1-1.9-1.2 7 7 0 0 1-1.3-1.6c-.1-.3 0-.4.1-.5l.5-.6c.1-.1.1-.2.2-.4v-.4a19 19 0 0 0-.6-1.3c-.2-.4-.4-.3-.6-.3h-.5c-.2 0-.4.1-.6.3s-.7.7-.7 1.7.7 2 1 2.1c.1.1 1.7 2.6 4.2 3.6.6.2 1 .4 1.4.5.6.2 1.1.2 1.5.1.5-.1 1.6-.6 1.8-1.3l.1-.6c0-.2 0-.3-.2-.4z"/></svg></a>
              <a href="#" aria-label="YouTube" style={{background:'#FF0000'}}><svg width="9" height="9" viewBox="0 0 24 24" fill="#fff"><path d="M23 12s0-3.5-.4-5.2a2 2 0 0 0-1.4-1.4C19.5 5 12 5 12 5s-7.5 0-9.2.4A2 2 0 0 0 1.4 6.8C1 8.5 1 12 1 12s0 3.5.4 5.2a2 2 0 0 0 1.4 1.4c1.7.4 9.2.4 9.2.4s7.5 0 9.2-.4a2 2 0 0 0 1.4-1.4C23 15.5 23 12 23 12zM10 15.5v-7l6 3.5z"/></svg></a>
            </div>
          </div>
          </div>
          <div className="copyright">© 2024 Rameswaram Dry Fish. All rights reserved.</div>
        </footer>
      </>
    );
  }

  return (
    <footer className="bg-[#1A237E] text-white mt-auto">
      <div className="max-w-[1280px] mx-auto px-[6px] md:px-6 lg:px-8 py-[14px] md:py-10" style={{boxSizing:'border-box', maxWidth:'100%', overflow:'hidden'}}>
        <div className="grid grid-cols-4 md:grid-cols-3 gap-[6px] md:gap-8 text-center max-[768px]:-translate-x-[8px]" style={{boxSizing:'border-box'}}>
          {/* SHOP */}
          <div className="flex flex-col items-center min-w-0">
            <h3 className="font-bold text-[10px] md:text-sm mb-[4px] md:mb-3 tracking-wide" style={{lineHeight:'1.3'}}>SHOP</h3>
            <nav className="space-y-[2px] md:space-y-2 flex flex-col items-center min-w-0">
              <Link href="/" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Home</Link>
              <Link href="/shop" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Shop</Link>
              <Link href="/shop" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>All Products</Link>
              <Link href="/contact" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Contact</Link>
            </nav>
          </div>

          {/* ABOUT US */}
          <div className="flex flex-col items-center min-w-0 md:hidden">
            <h3 className="font-bold text-[10px] md:text-sm mb-[4px] md:mb-3 tracking-wide" style={{lineHeight:'1.3'}}>ABOUT US</h3>
            <nav className="space-y-[2px] md:space-y-2 flex flex-col items-center min-w-0">
              <Link href="/about" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Our Story</Link>
              <Link href="/about" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Quality Process</Link>
              <Link href="/about" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Why Choose Us</Link>
            </nav>
          </div>

          {/* HELP & INFO */}
          <div className="flex flex-col items-center min-w-0">
            <h3 className="font-bold text-[10px] md:text-sm mb-[4px] md:mb-3 tracking-wide" style={{lineHeight:'1.3'}}>HELP & INFO</h3>
            <nav className="space-y-[2px] md:space-y-2 flex flex-col items-center min-w-0">
              <Link href="/shipping" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Shipping & Delivery</Link>
              <Link href="/returns" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>Return & Refund</Link>
              <Link href="/faqs" className="text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>FAQs</Link>
            </nav>
          </div>

          {/* CONTACT US */}
          <div className="flex flex-col items-center min-w-0">
            <h3 className="font-bold text-[10px] md:text-sm mb-[4px] md:mb-3 tracking-wide" style={{lineHeight:'1.3'}}>CONTACT US</h3>
            <div className="space-y-[2px] md:space-y-2 flex flex-col items-center min-w-0" style={{maxWidth:'100%'}}>
              <a href="tel:+919840443055" className="flex items-center justify-center gap-1 md:gap-2 text-[8px] md:text-[13px] text-white/80 hover:text-white" style={{overflowWrap:'anywhere', wordBreak:'break-word', maxWidth:'100%', lineHeight:'1.3'}}>
                <Phone size={10} className="md:w-[14px] md:h-[14px] shrink-0" /> <span style={{overflowWrap:'anywhere', wordBreak:'break-word'}}>+91 98404 43055</span>
              </a>
              <a href="mailto:nama@rameswaram.com" className="flex items-center justify-center gap-1 md:gap-2 text-[7px] md:text-[13px] text-white/80 hover:text-white" style={{whiteSpace:'nowrap', overflow:'hidden', textOverflow:'clip', maxWidth:'100%', lineHeight:'1.3', letterSpacing:'-0.2px'}}>
                <Mail size={10} className="md:w-[14px] md:h-[14px] shrink-0" /> <span style={{whiteSpace:'nowrap'}}>nama@rameswaram.com</span>
              </a>
            </div>
            <div className="flex gap-[5px] md:gap-2 mt-[5px] md:mt-4 justify-center flex-wrap" style={{maxWidth:'100%'}}>
              <a href="#" aria-label="Facebook" className="h-[18px] w-[18px] md:h-8 md:w-8 rounded-full bg-white text-[#1A237E] flex items-center justify-center hover:bg-white/90 shrink-0" style={{borderRadius:'50%'}}>
                <svg width="9" height="9" className="md:w-[14px] md:h-[14px]" viewBox="0 0 24 24" fill="currentColor"><path d="M14 8h3V3h-3c-2.7 0-4 1.3-4 4v2H7v5h3v5h5v-5h3l1-5h-4V7c0-.6.4-1 1-1z" /></svg>
              </a>
              <a href="#" aria-label="Instagram" className="h-[18px] w-[18px] md:h-8 md:w-8 rounded-full bg-gradient-to-br from-purple-500 via-pink-500 to-orange-400 text-white flex items-center justify-center shrink-0" style={{borderRadius:'50%'}}>
                <svg width="9" height="9" className="md:w-[14px] md:h-[14px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="2" y="2" width="20" height="20" rx="5" /><circle cx="12" cy="12" r="5" /><circle cx="17.5" cy="6.5" r="1.5" fill="currentColor" stroke="none" /></svg>
              </a>
              <a href="https://wa.me/919840443055" aria-label="WhatsApp" className="h-[18px] w-[18px] md:h-8 md:w-8 rounded-full bg-[#25D366] text-white flex items-center justify-center shrink-0" style={{borderRadius:'50%'}}>
                <svg width="9" height="9" className="md:w-[14px] md:h-[14px]" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18a8 8 0 0 1-4.1-1.1l-.3-.2-3 1 .8-2.9-.2-.3A8 8 0 1 1 12 20zm4.6-6.1c-.3-.1-1.6-.8-1.9-.9s-.4-.1-.6.1-.7.9-.8 1-.3.2-.5.1a6.5 6.5 0 0 1-1.9-1.2 7 7 0 0 1-1.3-1.6c-.1-.3 0-.4.1-.5l.5-.6c.1-.1.1-.2.2-.4v-.4a19 19 0 0 0-.6-1.3c-.2-.4-.4-.3-.6-.3h-.5c-.2 0-.4.1-.6.3s-.7.7-.7 1.7.7 2 1 2.1c.1.1 1.7 2.6 4.2 3.6.6.2 1 .4 1.4.5.6.2 1.1.2 1.5.1.5-.1 1.6-.6 1.8-1.3l.1-.6c0-.2 0-.3-.2-.4z"/></svg>
              </a>
              <a href="#" aria-label="YouTube" className="h-[18px] w-[18px] md:h-8 md:w-8 rounded-full bg-[#FF0000] text-white flex items-center justify-center shrink-0" style={{borderRadius:'50%'}}>
                <svg width="9" height="9" className="md:w-[14px] md:h-[14px]" viewBox="0 0 24 24" fill="currentColor"><path d="M23 12s0-3.5-.4-5.2a2 2 0 0 0-1.4-1.4C19.5 5 12 5 12 5s-7.5 0-9.2.4A2 2 0 0 0 1.4 6.8C1 8.5 1 12 1 12s0 3.5.4 5.2a2 2 0 0 0 1.4 1.4c1.7.4 9.2.4 9.2.4s7.5 0 9.2-.4a2 2 0 0 0 1.4-1.4C23 15.5 23 12 23 12zM10 15.5v-7l6 3.5z"/></svg>
              </a>
            </div>
          </div>
        </div>

        <div className="text-center text-[8px] md:text-[12px] text-white/60 pt-[6px] md:pt-6 mt-[6px] md:mt-8 border-t border-white/10" style={{lineHeight:'1.3'}}>
          © 2024 Rameswaram Dry Fish. All rights reserved.
        </div>
      </div>
    </footer>
  );
}
