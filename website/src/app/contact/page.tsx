'use client';
import { Phone, Mail, MapPin } from 'lucide-react';
import { useState } from 'react';

export default function ContactPage() {
  const [sent, setSent] = useState(false);
  return (
    <>
      <style>{`
        .contact-hero { background:#30247f; color:#fff; padding:44px 5% 42px; text-align:center; }
        .contact-hero h1 { margin:0; font-size:32px; font-weight:900; letter-spacing:.3px; }
        .contact-hero p { margin:10px auto 0; color:rgba(255,255,255,.8); font-size:13px; }
        .contact-wrap { background:#fff; padding:40px 5% 48px; }
        .contact-grid { max-width:1100px; margin:0 auto; display:grid; grid-template-columns:1fr 1fr; gap:0; border:1px solid #e8e8ef; }
        .contact-col { padding:28px; }
        .contact-col:first-child { border-right:1px solid #e8e8ef; }
        .contact-col h2 { margin:0 0 16px; color:#30247f; font-size:16px; font-weight:900; }
        .contact-col input, .contact-col textarea { width:100%; border:1px solid #e0e0e0; border-radius:8px; padding:10px 12px; font-size:13px; outline:none; }
        .contact-col input:focus, .contact-col textarea:focus { border-color:#30247f; }
        .contact-btn { width:100%; height:44px; border:none; border-radius:8px; background:#30247f; color:#fff; font-weight:800; font-size:13px; }
        .reach a { display:flex; align-items:center; gap:8px; color:#333; text-decoration:none; font-size:13px; margin:10px 0; }
        .reach a:hover { color:#30247f; }
        .map { border:1px solid #e8e8ef; border-radius:8px; overflow:hidden; height:260px; margin-top:16px; }
        .map iframe { width:100%; height:100%; border:0; display:block; }
        @media (max-width:768px){
          .contact-hero h1{font-size:26px;}
          .contact-grid{grid-template-columns:1fr;}
          .contact-col:first-child{border-right:none; border-bottom:1px solid #e8e8ef;}
          .contact-col{padding:20px;}
        }
      `}</style>

      <section className="contact-hero">
        <h1>Contact Us</h1>
        <p>We reply within 24 hours — call, WhatsApp, or send a message.</p>
      </section>

      <section className="contact-wrap">
        <div className="contact-grid">
          <div className="contact-col">
            <h2>Send a message</h2>
            {sent ? (
              <p className="text-sm text-green-600 mt-4">Thanks — we received your message. We will call you back soon.</p>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); setSent(true); }} className="space-y-3">
                <input required placeholder="Your name" />
                <input required placeholder="Phone (10 digits)" pattern="[0-9]{10}" />
                <textarea required placeholder="Your message" rows={4} />
                <button type="submit" className="contact-btn">Send Message</button>
              </form>
            )}
          </div>
          <div className="contact-col reach">
            <h2>Reach us</h2>
            <a href="tel:+919840443055"><Phone size={16} /> +91 98404 43055</a>
            <a href="mailto:nama@rameswaram.com"><Mail size={16} /> nama@rameswaram.com</a>
            <a href="https://wa.me/919840443055"><Phone size={16} /> WhatsApp: +91 98404 43055</a>
            <div style={{display:'flex',gap:8,color:'#333',fontSize:13,margin:'10px 0'}}><MapPin size={16} style={{marginTop:2}} /> Rameswaram, Tamil Nadu — delivering across TN</div>
            <div className="map">
              <iframe title="Rameswaram map" src="https://maps.google.com/maps?q=Rameswaram%20Tamil%20Nadu&t=&z=11&ie=UTF8&iwloc=&output=embed" loading="lazy" />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
