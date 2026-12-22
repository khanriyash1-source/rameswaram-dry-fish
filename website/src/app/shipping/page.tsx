import Link from 'next/link';
export default function ShippingPage() {
  return (
    <>
      <style>{`
        .help-hero { background:#30247f; color:#fff; padding:44px 5% 42px; text-align:center; }
        .help-hero h1 { margin:0; font-size:32px; font-weight:900; }
        .help-hero p { margin:10px auto 0; color:rgba(255,255,255,.8); font-size:13px; max-width:600px; line-height:1.6; }
        .help-wrap { background:#fff; padding:40px 5% 48px; }
        .help-card { max-width:900px; margin:0 auto; border:1px solid #e8e8ef; padding:28px; }
        .help-card p { font-size:13px; line-height:1.7; color:#333; margin:0 0 12px; }
        .help-card a { color:#30247f; font-weight:700; text-decoration:none; }
      `}</style>
      <section className="help-hero"><h1>Shipping & Delivery</h1><p>Across Tamil Nadu — fast, sealed, and trackable.</p></section>
      <section className="help-wrap"><div className="help-card">
        <p>We ship across Tamil Nadu. Orders are packed hygienically and dispatched within 24 hours. Delivery typically 2–5 business days depending on pincode.</p>
        <p>Shipping fee is calculated at checkout. You will receive tracking details on WhatsApp / email once shipped.</p>
        <p>Questions? <Link href="/contact">Contact us</Link>.</p>
      </div></section>
    </>
  );
}
