/** The "Getting help" part of real GOV.UK travel advice pages, December 2026, cut after the section that follows. */
const NEXT = `<h2 id="contact-your-travel-provider-and-insurer">Contact your travel provider and insurer</h2>
<p>Contact your travel provider if you are in an emergency abroad. Call 020 7008 5000 in the UK.</p>`;

const PAGES: Record<string, { reviewed_at: string; body: string }> = {
  "South Korea": {
    reviewed_at: "2026-12-09T10:33:38Z",
    body: `<h2 id="emergency-services-in-south-korea">Emergency services in South Korea</h2>
<p>Ambulance: 119</p>

<p>Fire: 119</p>

<p>Police: 112</p>

<h2 id="english-language-support">English language support</h2>
<p>Call 1330 to contact the travel hotline.</p>`,
  },
  "United Arab Emirates": {
    reviewed_at: "2026-11-18T16:33:03Z",
    body: `<h2 id="emergency-services-in-the-united-arab-emirates-uae">Emergency services in the United Arab Emirates (<abbr title="United Arab Emirates">UAE</abbr>)  </h2>
<p>Ambulance: 998 </p>
<p>Fire:&nbsp;997 </p>
<p>Police: 999 </p>
${NEXT}`,
  },
  Austria: {
    reviewed_at: "2026-12-18T16:31:04Z",
    body: `<h2 id="emergency-services-austria">Emergency services Austria</h2>
<ul><li>Ambulance or rescue: 144</li><li>Fire: 122</li><li>Police: <a href="https://example.org">133</a></li></ul>
${NEXT}`,
  },
  Madagascar: {
    reviewed_at: "2026-11-16T10:56:40Z",
    body: `<h2 id="emergency-services-in-madagascar">Emergency services in Madagascar </h2>
<h3 id="ambulance-or-police-emergency">Ambulance or police emergency </h3>
<p>Telephone: 17  </p>
<p>Mobile: 117  </p>
<p>To contact the police station directly, call 19, or 119 from a mobile phone. </p>
<h3 id="fire">Fire </h3>
<p>Telephone: 18  </p>
<p>Mobile: 118 </p>
${NEXT}`,
  },
  "South Sudan": {
    reviewed_at: "2026-08-25T09:10:08Z",
    body: `<h2 id="emergency-services-in-south-sudan">Emergency services in South Sudan</h2>
<p>There are no central emergency numbers in South Sudan.</p>
${NEXT}`,
  },
  "North Korea": { reviewed_at: "2026-10-01T09:00:00Z", body: NEXT },
};

/** The answer of GOV.UK's content API for one country. */
export function govUkPage(country: string) {
  const { reviewed_at, body } = PAGES[country]!;
  return {
    details: {
      reviewed_at,
      parts: [
        {
          slug: "warnings-and-insurance",
          body: "<p>Emergency services may be slow. Call 000.</p>",
        },
        { slug: "getting-help", body },
      ],
    },
  };
}
