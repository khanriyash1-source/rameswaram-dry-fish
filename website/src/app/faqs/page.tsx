import Link from 'next/link';
const faqs = [
  { q: 'Is your dry fish 100% natural?', a: 'Yes — sun-dried traditionally with no artificial preservatives.' },
  { q: 'Where do you deliver?', a: 'Across Tamil Nadu. Other states coming soon.' },
  { q: 'How long does delivery take?', a: '2–5 business days after dispatch. You get tracking via WhatsApp/email.' },
  { q: 'How is it packaged?', a: 'Hygienically sealed packs, quality-checked before dispatch.' },
  { q: 'What payment methods?', a: 'UPI / Cards / NetBanking via Razorpay and COD where available.' },
];
export default function FaqsPage() {
  return (
    <>
      <style>{`
        .help-hero { background:#30247f; color:#fff; padding:44px 5% 42px; text-align:center; }
        .help-hero h1 { margin:0; font-size:32px; font-weight:900; }
        .help-hero p { margin:10px auto 0; color:rgba(255,255,255,.8); font-size:13px; }
        .help-wrap { background:#fff; padding:40px 5% 48px; }
        .faq-list { max-width:900px; margin:0 auto; border:1px solid #e8e8ef; }
        .faq-item { padding:18px 22px; border-bottom:1px solid #e8e8ef; }
        .faq-item:last-child { border-bottom:none; }
        .faq-item h3 { margin:0; font-size:14px; font-weight:900; color:#30247f; }
        .faq-item p { margin:8px 0 0; font-size:13px; line-height:1.6; color:#333; }
      `}</style>
      <section className="help-hero"><h1>FAQs</h1><p>Quick answers — still need help? Contact us.</p></section>
      <section className="help-wrap">
        <div className="faq-list">
          {faqs.map((f) => (
            <div key={f.q} className="faq-item">
              <h3>{f.q}</h3>
              <p>{f.a}</p>
            </div>
          ))}
        </div>
        <p style={{textAlign:'center',fontSize:13,marginTop:18,color:'#333'}}>More questions? <Link href="/contact" style={{color:'#30247f',fontWeight:700,textDecoration:'none'}}>Contact us</Link>.</p>
      </section>
    </>
  );
}
