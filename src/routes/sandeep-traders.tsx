import { createFileRoute } from "@tanstack/react-router";
import { Languages, MapPin, MessageCircle, Phone, Wheat } from "lucide-react";
import { useState } from "react";

// Public business contact only. Never read session, customer or ledger data here.
const title = "Sandeep Traders · M/S Shri Gokul Traders, Sultanpur";
const description =
  "Wholesale and retail food trading in Sultanpur, Uttar Pradesh. Contact Sandeep Traders for current rates, availability and quantities.";
const phone = "918318567681";
const address = "438, Shahganj, Sultanpur, Uttar Pradesh 228001, India";

export const Route = createFileRoute("/sandeep-traders")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
    ],
  }),
  component: SandeepTraders,
});

function SandeepTraders() {
  const [hindi, setHindi] = useState(false);
  return (
    <div lang={hindi ? "hi" : "en-IN"} className="min-h-screen bg-[#faf9f2] text-[#123d30]">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-5 py-5 sm:px-10">
        <div className="flex items-center gap-2.5">
          <span className="rounded-full bg-[#123d30] p-2 text-[#ffda84]">
            <Wheat aria-hidden size={23} />
          </span>
          <span lang="en" className="font-serif text-xl font-semibold tracking-tight sm:text-2xl">
            Sandeep Traders
          </span>
        </div>
        <button
          type="button"
          lang={hindi ? "en" : "hi"}
          onClick={() => setHindi(!hindi)}
          className="flex min-h-11 items-center gap-2 rounded-full border border-[#123d30]/30 px-4 font-medium hover:bg-[#e9eddf]"
        >
          <Languages aria-hidden size={18} />
          {hindi ? "English" : "हिन्दी"}
        </button>
      </header>
      <main>
        <section className="overflow-hidden bg-[#103d30] text-[#fffdf3]">
          <div className="mx-auto grid max-w-6xl items-end px-5 sm:px-10 md:grid-cols-[1.2fr_1fr]">
            <div className="relative z-10 pt-12 pb-3 sm:pt-16 md:py-20">
              <p className="mb-6 flex items-center gap-2 text-sm font-semibold tracking-widest text-[#ffda84] uppercase">
                <MapPin aria-hidden size={17} />
                {hindi ? "सुल्तानपुर, उत्तर प्रदेश" : "Sultanpur, Uttar Pradesh"}
              </p>
              <h1 className="font-serif text-[clamp(2.7rem,6.3vw,5.2rem)] leading-[1.08] tracking-tight">
                {hindi ? "संदीप ट्रेडर्स" : "Sandeep Traders"}
              </h1>
              <p className="mt-5 max-w-md text-lg leading-relaxed text-[#f0f3e8]">
                {hindi
                  ? "खाद्य सामग्री का थोक और खुदरा व्यापार। आज के भाव और उपलब्ध मात्रा के लिए हमसे संपर्क करें।"
                  : "Wholesale and retail food trading. Ask us about today’s rates, available quantities and bulk orders."}
              </p>
              <div className="mt-8 flex flex-wrap gap-3 font-semibold">
                <a
                  className="flex min-h-12 items-center gap-2 rounded-full bg-[#ffda84] px-5 text-[#103d30] hover:bg-[#ffe4a3]"
                  href={`https://wa.me/${phone}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <MessageCircle aria-hidden size={19} />
                  {hindi ? "व्हाट्सऐप करें" : "WhatsApp us"}
                </a>
                <a
                  className="flex min-h-12 items-center gap-2 rounded-full border border-white/60 px-5 hover:bg-white/10"
                  href={`tel:+${phone}`}
                >
                  <Phone aria-hidden size={18} />
                  {hindi ? "कॉल करें" : "Call us"}
                </a>
              </div>
            </div>
            <Fields />
          </div>
        </section>
        <section className="mx-auto grid max-w-6xl gap-7 px-5 py-10 sm:px-10 md:grid-cols-[1fr_1.1fr_0.8fr] md:py-14">
          <div>
            <h2 className="mb-2 text-sm font-bold tracking-wider text-[#506747] uppercase">
              {hindi ? "पंजीकृत नाम" : "Registered business"}
            </h2>
            <p lang="en" className="font-serif text-2xl font-semibold">
              M/S Shri Gokul Traders
            </p>
          </div>
          <div>
            <h2 className="mb-2 text-sm font-bold tracking-wider text-[#506747] uppercase">
              {hindi ? "पंजीकृत कार्यालय" : "Registered office"}
            </h2>
            <address className="max-w-64 leading-relaxed not-italic">
              {hindi ? "438, शाहगंज, सुल्तानपुर, उत्तर प्रदेश 228001, भारत" : address}
            </address>
          </div>
          <div>
            <h2 className="mb-2 text-sm font-bold tracking-wider text-[#506747] uppercase">
              {hindi ? "फ़ोन और व्हाट्सऐप" : "Phone & WhatsApp"}
            </h2>
            <a
              className="text-xl font-semibold underline decoration-[#93a588] underline-offset-4 hover:decoration-current"
              href={`tel:+${phone}`}
            >
              +91 83185 67681
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}

// An original field illustration keeps the page self-contained on slow connections.
function Fields() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 480 365"
      className="mx-auto -mt-3 w-full max-w-96 md:mt-0 md:w-[116%] md:max-w-none"
      fill="none"
    >
      <defs>
        <pattern
          id="grain-lines"
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(35)"
        >
          <path d="M0 0V6" stroke="#fbe3a1" strokeWidth="2" />
        </pattern>
        <g id="ear" stroke="currentColor" strokeWidth="2" fill="currentColor">
          <path d="M0 0V-196M0-70Q-15-123-50-127Q-16-102 0-45M0-52Q14-92 39-100Q12-76 0-29" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <g key={i} transform={`translate(0 ${-125 - i * 12})`}>
              <path d="M0 0Q-13-2-14-20Q-2-14 0 0M0 0Q13-2 14-20Q2-14 0 0" />
              <path d="M-14-20L-21-45M14-20L21-45" strokeWidth="1.2" />
            </g>
          ))}
          <path d="M0-191Q-9-204 0-216Q9-204 0-191M0-206V-235" />
        </g>
      </defs>
      <circle cx="255" cy="164" r="110" fill="#ecac4c" />
      <circle cx="255" cy="164" r="123" stroke="#ffda84" strokeDasharray="1 6" strokeWidth="7" />
      <path d="M62 170H323M100 154H221M301 121H429M346 136H465" stroke="#ffe6a2" opacity=".68" />
      <path d="M5 276Q86 165 224 211T480 180V365H5" fill="#6d9564" />
      <path d="M5 276Q86 165 224 211T480 180V365H5" fill="url(#grain-lines)" opacity=".55" />
      <path d="M-40 317Q181 199 530 280V370H-40" fill="#265744" />
      <g stroke="#bbcf90" strokeWidth="2">
        {Array.from({ length: 12 }, (_, i) => (
          <path key={i} d={`M${i * 37 - 55} 370Q${i * 15 + 20} 280 310 250`} />
        ))}
      </g>
      <path d="M132 369Q292 237 535 269V370" fill="#123d30" />
      <g stroke="#e8bb66" strokeWidth="2">
        {Array.from({ length: 9 }, (_, i) => (
          <path key={i} d={`M${i * 41 + 134} 370Q${i * 22 + 277} 255 525 ${269 + i * 10}`} />
        ))}
      </g>
      <g color="#ffdc87">
        <use href="#ear" transform="translate(126 372) rotate(-22) scale(.98)" />
        <use href="#ear" transform="translate(149 370) rotate(-7) scale(1.3)" />
        <use href="#ear" transform="translate(161 378) rotate(17) scale(1.07)" />
      </g>
    </svg>
  );
}
