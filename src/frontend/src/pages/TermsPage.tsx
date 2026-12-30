import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';

export default function TermsPage() {
  return (
    <PublicLayout>
      <PublicPageTitle title="Terms of Service" lead="Last updated: December 30, 2026" />

      <div className="mt-10 max-w-[42rem] [&_section]:border-t [&_section]:border-border [&_section]:py-6 [&_h2]:mb-2 [&_h2]:text-[1.125rem] [&_h2]:font-medium [&_h2]:text-foreground [&_p]:text-[0.9375rem] [&_p]:leading-relaxed [&_p]:text-foreground/85 [&_li]:text-[0.9375rem] [&_li]:leading-relaxed [&_li]:text-foreground/85 [&_a]:text-foreground [&_a]:underline [&_a]:decoration-foreground/30 [&_a]:underline-offset-4">
              <section>
                <h2>1. The service</h2>
                <p>
                  Budgeting Dashboard (“the app”) is a free personal project run by Ondřej Kutil in the Czech Republic. By creating an account or using the app you agree to these terms.
                </p>
              </section>

              <section>
                <h2>2. Your account</h2>
                <p>
                  You need to be at least 15. Keep your password to yourself, enter only data you are allowed to use, and do not try to get into other people’s data, overload the service or break it. An account that does can be closed. You can delete yours at any time on the profile page.
                </p>
              </section>

              <section>
                <h2>3. No financial advice</h2>
                <p>
                  Nothing in the app is financial, investment, tax, legal or accounting advice. Figures are calculated from what you enter and from outside price and exchange rate sources, and can be wrong. Check anything that matters before you act on it.
                </p>
              </section>

              <section>
                <h2>4. No promises about availability</h2>
                <p>
                  The app is provided as it is. It can have bugs, be unavailable, change or be shut down. Keep your own copy of anything you cannot afford to lose. If I plan to shut it down, I will try to give you time to export your data first.
                </p>
              </section>

              <section>
                <h2>5. Liability</h2>
                <p>
                  To the extent the law allows, I am not liable for losses that come from using a free service, such as calculation errors, outages or lost data.
                </p>
                <p className="mt-2">
                  Nothing here limits liability that cannot be limited by law, including for harm caused intentionally or through gross negligence, harm to your natural rights, your rights as a consumer or as the weaker party, or your rights under data protection law.
                </p>
              </section>

              <section>
                <h2>6. Your data</h2>
                <p>
                  What you enter stays yours. How it is handled is described in the <a href="/privacy">Privacy Policy</a>.
                </p>
              </section>

              <section>
                <h2>7. Changes</h2>
                <p>
                  These terms can change. The date at the top changes with them, and important changes are noted in What’s new. If you do not agree with a change, you can export your data and delete your account.
                </p>
              </section>

              <section>
                <h2>8. Law and contact</h2>
                <p>
                  Czech law applies. If you live elsewhere in the EU, you keep the protections your own country’s law gives you. Questions go to <a href="mailto:me@ondrejkutil.com">me@ondrejkutil.com</a>.
                </p>
              </section>
      </div>
    </PublicLayout>
  );
}
