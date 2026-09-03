import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Help & Jewellery Care",
  description: "Sunaar jewellery sizing, demo delivery and returns, care, privacy, and local technical-demo terms.",
  alternates: { canonical: "/help" },
};

const sizes = [
  ["Rings", "10–22", "Even sizes", "Confirm finger and knuckle fit"],
  ["Bangles", "2.2–2.8", "0.2 steps", "Confirm inner diameter"],
  ["Bracelets", "6.5 / 7 / 7.5 in", "0.5 in", "Confirm wrist fit"],
  ["Chains", "16 / 18 / 20 / 22 in", "2 in", "Confirm intended fall"],
  ["Necklaces", "One Size", "—", "Showroom styling"],
  ["Earrings", "One Size", "—", "Confirm wearing comfort"],
  ["Sets", "One Size", "—", "Confirm included components"],
];

export default function HelpPage() {
  return (
    <div className="inner-page help-page help-page--concierge">
      <header className="catalog-hero help-hero">
        <div>
          <p className="eyebrow">Sunaar concierge / Demo care</p>
          <h1>Everything clear. Nothing hidden.</h1>
          <p>Jewellery sizing, complimentary demo delivery, care, and exactly how this local checkout works.</p>
        </div>
        <nav className="help-quick-nav" aria-label="Help topics">
          <a href="#size-guide"><span>01</span>Jewellery sizing</a>
          <a href="#shipping"><span>02</span>Demo delivery</a>
          <a href="#care"><span>03</span>Jewellery care</a>
          <a href="#questions"><span>04</span>Questions</a>
          <a href="#privacy"><span>05</span>Data &amp; demo terms</a>
        </nav>
      </header>

      <aside className="prototype-disclosure" aria-label="Demo notice">
        <span>Important</span>
        <p>
          This is a local technical demo. No real payment, order, parcel or external fulfilment is created.
          Test checkout details stay inside the local development stack.
        </p>
        <Link className="text-link" href="/shop">Explore the jewellery</Link>
      </aside>

      <section id="size-guide" className="help-section help-size-guide" aria-labelledby="size-title">
        <div className="help-section__heading">
          <p className="eyebrow">01 / Jewellery sizing</p>
          <h2 id="size-title">A useful starting point, not a final fit.</h2>
          <p>Options below are synthetic demo data. Confirm ring, bangle, bracelet and chain measurements at a Sunaar showroom before selection.</p>
        </div>
        <div className="table-scroll" tabIndex={0} aria-label="Jewellery demo option table; scroll horizontally">
          <table>
            <caption>Jewellery demo options and confirmation guidance</caption>
            <thead><tr><th scope="col">Type</th><th scope="col">Demo options</th><th scope="col">Steps</th><th scope="col">Confirmation</th></tr></thead>
            <tbody>
              {sizes.map((row) => <tr key={row[0]}><th scope="row">{row[0]}</th>{row.slice(1).map((cell, index) => <td key={`${row[0]}-${index}`}>{cell}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        <div className="fit-notes" aria-label="Jewellery sizing notes">
          <p><span>Ring fit</span>Measure the intended finger and allow for the knuckle; confirm in person.</p>
          <p><span>Bangle & bracelet</span>Measure the widest hand or wrist point according to the jewellery form.</p>
          <p><span>Chain & necklace</span>Choose by the intended fall, then style the final length at a showroom.</p>
        </div>
      </section>

      <section id="shipping" className="help-section help-columns">
        <div className="help-service-card">
          <p className="eyebrow">02 / Demo delivery</p>
          <h2>Complimentary in the current configuration.</h2>
          <p>The server currently applies complimentary demo delivery. It calculates a signed total, but no dispatch, parcel or shipment request is created.</p>
          <ul><li>Shipping mode remains configurable for later business review.</li><li>The demo summary shows server-authoritative synthetic totals.</li><li>No delivery promise or tax invoice is issued.</li></ul>
        </div>
        <div className="help-service-card">
          <p className="eyebrow">03 / Demo returns</p>
          <h2>A reversible local workflow.</h2>
          <p>Return and exchange states exist only so admin operations can be tested. No real pickup, refund, replacement or exchange is initiated.</p>
          <ul><li>Local status changes can be reset.</li><li>No money moves through a provider.</li><li>Live policy copy remains a launch decision.</li></ul>
        </div>
      </section>

      <section id="care" className="help-section help-care" aria-labelledby="care-title">
        <header className="help-section__heading">
          <p className="eyebrow">04 / Jewellery care</p>
          <h2 id="care-title">Keep every surface considered.</h2>
          <p>Final care depends on the confirmed metal, stones, setting and finish. Ask the showroom for piece-specific guidance.</p>
        </header>
        <div className="care-grid">
          <article><span>01</span><h3>Store separately</h3><p>Keep pieces in soft individual pouches so metal, stones and closures do not rub against each other.</p></article>
          <article><span>02</span><h3>Keep chemistry away</h3><p>Avoid moisture, fragrance, cosmetics and household chemicals before and after wear.</p></article>
          <article><span>03</span><h3>Inspect before wear</h3><p>Check clasps, links and settings, then request professional cleaning or inspection at a showroom.</p></article>
        </div>
      </section>

      <section id="privacy" className="help-section help-columns" aria-label="Data and demo terms">
        <div className="help-service-card">
          <p className="eyebrow">05 / Local data</p><h2>Private by design.</h2>
          <p>Bag, wishlist, mock orders and admin workflows stay inside this local development stack. No ad pixel, live payment processor or shipping provider receives the data.</p>
          <ul><li>No card, UPI or bank details are requested.</li><li>The assistant has no lead or callback form.</li><li>Local test records can be reset before production migration.</li></ul>
        </div>
        <div className="help-service-card">
          <p className="eyebrow">Demo terms</p><h2>Clear boundaries.</h2>
          <p>Names, prices, weights, purity, stones, options, stock, delivery and provider states are deterministic simulations, not a public commercial offer.</p>
          <ul><li>No demo order creates a legal purchase or charge.</li><li>No parcel, pickup, refund or payout leaves the local system.</li><li>Every certification statement requires showroom confirmation.</li></ul>
        </div>
      </section>

      <section id="questions" className="help-section faq-list help-faq" aria-labelledby="questions-title">
        <header className="help-section__heading"><p className="eyebrow">06 / Questions</p><h2 id="questions-title">The details, answered.</h2></header>
        <div className="faq-list__items">
          <details><summary>Is this a live shop?</summary><p>No. It is a local technical storefront demo; no real payment, commercial order or external fulfilment request is submitted.</p></details>
          <details><summary>Are the products and photographs original?</summary><p>The photographs come from Sunaar’s authentic published v7 collection gallery. Product names, prices, weights, purity, stones, options and stock are synthetic demo data; certification and specifications require showroom confirmation.</p></details>
          <details><summary>Why are there detail images but no alternate angles?</summary><p>Each product uses one published source image plus a Sharp-generated full or detail crop. The interface never claims that a crop is another camera angle.</p></details>
          <details><summary>What is saved for Bag and wishlist?</summary><p>A signed guest-session cookie connects this browser to local Bag and wishlist records. No customer account or third-party advertising tracker is added.</p></details>
          <details><summary>Why does demo checkout create a reference?</summary><p>The backend creates a duplicate-safe mock reference so order, inventory, return and admin journeys can be tested. It never reaches a live payment or delivery partner.</p></details>
        </div>
      </section>

      <section className="help-closing">
        <div><p className="eyebrow">Still deciding?</p><h2>Return to the piece. Confirm at the showroom.</h2></div>
        <div className="help-closing__actions"><Link className="primary-button" href="/shop?sort=newest">Explore new jewellery</Link><Link className="text-link" href="/stores">Find a showroom</Link></div>
      </section>
    </div>
  );
}
