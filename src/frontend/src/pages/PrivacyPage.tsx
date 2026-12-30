import { useEffect } from 'react';
import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';

export default function PrivacyPage() {
  // The page is lazy-loaded, so the browser's own jump to #screenshot-import / #trading212 (linked from
  // the dashboard) fires before the section exists. Redo it once mounted.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, []);

  return (
    <PublicLayout>
      <PublicPageTitle title="Privacy Policy" lead="Last updated: December 30, 2026" />

      <div className="mt-10 max-w-[42rem] [&_section]:border-t [&_section]:border-border [&_section]:py-6 [&_h2]:mb-2 [&_h2]:text-[1.125rem] [&_h2]:font-medium [&_h2]:text-foreground [&_p]:text-[0.9375rem] [&_p]:leading-relaxed [&_p]:text-foreground/85 [&_li]:text-[0.9375rem] [&_li]:leading-relaxed [&_li]:text-foreground/85 [&_a]:text-foreground [&_a]:underline [&_a]:decoration-foreground/30 [&_a]:underline-offset-4">
              <section>
                <h2>1. Who is responsible</h2>
                <p>
                  Budgeting Dashboard (“the app”) is a personal project run by Ondřej Kutil in the Czech Republic, who is the controller of your personal data under the GDPR. Write to <a href="mailto:me@ondrejkutil.com">me@ondrejkutil.com</a> about anything in this policy.
                </p>
              </section>

              <section>
                <h2>2. What is stored</h2>
                <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
                  <li>Your email address, your name if you give one, and your password in hashed form, which cannot be read back</li>
                  <li>The basic profile Google or GitHub sends, if you sign in with one of them</li>
                  <li>The finances you enter or import: transactions, merchants and notes, accounts, categories, tags, budgets, savings funds, recurring payments, investments and dividend settings</li>
                  <li>For shared costs: the names of the people you share with, what is owed, and your account number if you save it for payment requests</li>
                  <li>Your settings, such as currency and language</li>
                  <li>If you connect Trading212: your API key and secret (encrypted) and the positions, orders, payments and values read with them</li>
                  <li>Technical records: when the account was made and last used, sign-in history, IP address, browser type and error logs</li>
                </ul>
                <p className="mt-2">
                  You decide what goes into notes and names. Enter only what you need, especially about other people or anything sensitive such as health.
                </p>
              </section>

              <section>
                <h2>3. Why it is used, and the legal basis</h2>
                <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
                  <li><strong>To run the app for you</strong> (your account, your data, and the imports and connections you ask for): performance of our agreement, GDPR Art. 6(1)(b)</li>
                  <li><strong>To keep it working and safe</strong> (logs, error alerts, rate limits, backups) and to handle the names of people you share costs with: legitimate interest, Art. 6(1)(f)</li>
                </ul>
                <p className="mt-2">
                  Your data is not sold, not used for advertising and not shared with tracking networks. The app makes no automated decisions about you. I can technically read what is stored, and only do so to fix a problem or when you ask.
                </p>
              </section>

              <section>
                <h2>4. Where it is and who receives it</h2>
                <p>
                  The database (Supabase) and the server (Render) are in Frankfurt, Germany. Backups are kept on my own computer at home.
                </p>
                <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
                  <li><strong>Supabase:</strong> database, sign-in and account emails</li>
                  <li><strong>Render:</strong> runs the website and the server, and keeps their logs</li>
                  <li><strong>Cloudflare:</strong> delivers the website, so it sees your IP address and browser</li>
                  <li><strong>Google and GitHub:</strong> sign-in, only if you choose it</li>
                  <li><strong>Groq:</strong> the AI behind the optional imports (section 5)</li>
                  <li><strong>Zoho:</strong> mail you send me, stored in the EU</li>
                  <li><strong>Trading212:</strong> supplies your portfolio if you connect it (section 6)</li>
                  <li><strong>AI apps you connect</strong> (such as Claude or ChatGPT): section 7</li>
                </ul>
                <p className="mt-2">
                  Several of these are US companies. Where data leaves the EU, it relies on the EU-US Data Privacy Framework or the European Commission’s standard contractual clauses in the provider’s data processing terms. Ask me for details.
                </p>
              </section>

              <section id="screenshot-import">
                <h2>5. Screenshot Import (AI Processing)</h2>
                <p>
                  Screenshot import is optional and only available when enabled for your account. When you use it, the following is sent to <a href="https://groq.com" target="_blank" rel="noreferrer">Groq</a>, which runs the AI models that read the image:
                </p>
                <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
                  <li>The screenshot you upload, and then the transactions read from it (merchants, amounts, dates) as text for a second matching step</li>
                  <li>The names of your categories, accounts, savings funds and tags, with basic details such as category type and account type and currency, so the result can be matched to them</li>
                  <li>A few of your past merchants and transaction notes that resemble the merchants found, so they are categorised the way you did before</li>
                  <li>Any instructions you type into the import form</li>
                </ul>
                <p className="mt-2">
                  We do not store the screenshot. It is held in memory only for the duration of the request; only the transactions you review and confirm are saved. Groq processes the data under its own terms. According to its <a href="https://console.groq.com/docs/your-data" target="_blank" rel="noreferrer">data documentation</a> and <a href="https://console.groq.com/docs/legal/services-agreement" target="_blank" rel="noreferrer">services agreement</a>, Groq does not use API inputs or outputs to train models, and does not retain inference data by default, except that it may temporarily log requests (for up to 30 days) when troubleshooting errors or investigating abuse. Groq stores data in the United States. These are Groq's own statements, which we cannot independently verify and which Groq may change; see also its <a href="https://groq.com/privacy-policy" target="_blank" rel="noreferrer">privacy policy</a>.
                </p>
                <p className="mt-2">
                  The specific AI models used are third-party models hosted by Groq and may change over time without notice as models are updated or retired. Results are machine-generated and can be wrong, which is why every imported transaction is shown for review before it is saved. Before uploading, we recommend cropping or blurring anything you do not want to share, such as account numbers, balances or other people's names.
                </p>
              </section>

              <section id="statement-import">
                <h2>5a. Importing your bank data</h2>
                <p>
                  Importing your bank data (a CSV or Excel export) is optional and only available when enabled for your account. To suggest a category for each merchant, it sends merchant names and payment messages from your file, without amounts, dates or account numbers, together with the names of your categories, to the same AI provider described in section 5. The file itself is processed in memory and not stored; only the transactions you review and confirm are saved. You can switch the AI suggestions off on the upload screen; categories then come only from how you filed the same merchants before, and nothing is sent to the AI provider. Transfers to or from the account holder's own name are never sent.
                </p>
              </section>

              <section id="trading212">
                <h2>6. Trading212</h2>
                <p>
                  Connecting Trading212 is optional. Create a <strong>read-only</strong> API key with only the account, portfolio and history permissions, never one that can place orders or move money. The key and secret are encrypted before they are stored, and only the server can decrypt them. Disconnecting deletes them and lets you choose whether to delete the history too. You can also revoke the key in Trading212.
                </p>
              </section>

              <section>
                <h2>7. Connected AI apps</h2>
                <p>
                  You can connect an AI app to your account. You approve it first, and it can then read and change your data when you ask it to. What it receives is handled by that app’s provider under its own terms and privacy policy, often outside the EU. Remove the connector in that app to stop using it, and write to me if you want its access cancelled.
                </p>
              </section>

              <section>
                <h2>8. Cookies and browser storage</h2>
                <p>
                  The app keeps your sign-in tokens and settings such as theme, privacy mode and filters in your browser’s storage. All of it is needed for the app to work. There are no tracking or advertising cookies.
                </p>
              </section>

              <section>
                <h2>9. How long it is kept</h2>
                <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
                  <li>Your account and data: until you delete them or your account</li>
                  <li>Backups: up to about 12 months, then they are deleted. A deleted account stays in them until then, and is deleted again if a backup is ever restored</li>
                  <li>Sign-in history (email, time and action): kept for security and not removed automatically, even after the account is deleted. Ask and I will remove yours</li>
                  <li>Server logs: for the short period the hosting providers keep them</li>
                </ul>
                <p className="mt-2">
                  You can delete your account on the profile page. Row-level security keeps each account’s data apart, but no service can promise that nothing will ever be lost or breached.
                </p>
              </section>

              <section>
                <h2>10. Your rights</h2>
                <p>
                  You can ask to see your data, correct it, delete it, restrict or object to its use, and get a copy you can take elsewhere. The profile page exports your transactions; write to me for everything else. I answer within one month.
                </p>
                <p className="mt-2">
                  If you think your data is handled wrongly, you can complain to the Czech data protection office, <a href="https://uoou.gov.cz" target="_blank" rel="noreferrer">Úřad pro ochranu osobních údajů</a>, or to the authority where you live.
                </p>
              </section>

              <section>
                <h2>11. Changes and contact</h2>
                <p>
                  When this policy changes, the date at the top changes, and important changes are noted in What’s new. Questions go to <a href="mailto:me@ondrejkutil.com">me@ondrejkutil.com</a> or a <a href="https://github.com/OndrejKutil/budgeting_dashboard" target="_blank" rel="noreferrer">GitHub issue</a> (issues are public, so leave personal details out).
                </p>
              </section>
      </div>
    </PublicLayout>
  );
}
