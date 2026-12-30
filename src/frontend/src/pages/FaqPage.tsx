import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PublicLayout, PublicPageTitle } from '@/components/public/PublicLayout';
import { CONTACT_EMAIL } from '@/components/public/PublicFooter';

const FAQ_GROUPS = [
  {
    title: 'Saving',
    faqs: [
      {
        question: 'I have a savings account at my bank. How do I record money going there?',
        answer:
          'You do not need to add the account. Record the money from your everyday account with a Saving category and pick a fund.',
      },
      {
        question: 'What is the difference between an account and a fund?',
        answer:
          'An account is where you spend from. A fund is what money is for. Only money put into funds counts as saved.',
      },
      {
        question: 'Why does Saved show 0 although I moved money to savings?',
        answer:
          'A transfer only moves money between accounts. To count it, record it into a fund instead. If you already made transfers, delete them and enter them again as saving into a fund.',
      },
      {
        question: 'How do I spend money from a fund?',
        answer:
          'Add a transaction, switch to From fund, and pick the fund and the account the money goes back to. You can also turn on Pay from a fund on the purchase itself.',
      },
      {
        question: 'Can I save without a goal?',
        answer:
          'Yes. Make a fund such as General savings and leave the target at 0.',
      },
      {
        question: 'Why can savings be negative?',
        answer:
          'Saved is a net figure: money put into savings funds minus money taken out. If you withdraw more than you put in during a period, it is negative.',
      },
      {
        question: 'Why are savings not counted as expenses, or withdrawals as income?',
        answer:
          'Saving money is moving it to another purpose, not spending it. Taking it out again does not create new money, so it raises Cash flow instead of Income.',
      },
    ],
  },
  {
    title: 'Figures',
    faqs: [
      {
        question: 'Why is Profit different from Cash flow?',
        answer:
          'Profit is what remains of your income after expenses and investments. Cash flow also takes savings into account: putting money into savings lowers it and taking money out raises it.',
      },
      {
        question: 'Are investments counted as expenses?',
        answer:
          'No. Investments are tracked separately so normal spending and investing do not get mixed together.',
      },
    ],
  },
  {
    title: 'Getting data in and out',
    faqs: [
      {
        question: 'Can I connect my bank account?',
        answer:
          'There is no automatic sync. You can type entries in, import a bank statement file, or ask an AI assistant to import it.',
      },
      {
        question: 'Can I use it with Claude or another AI assistant?',
        answer:
          'Yes. The AI assistant page, in the top menu, shows how to connect it.',
      },
      {
        question: 'Can I get my data out, or delete it?',
        answer:
          'Yes. Profile has an export of your transactions, categories, accounts and funds as CSV, and a button that deletes your account and all its data.',
      },
    ],
  },
  {
    title: 'Account and app',
    faqs: [
      {
        question: 'Is my data safe?',
        answer:
          'The app uses modern infrastructure and authentication, but it is a personal project rather than audited commercial finance software. Avoid storing irreplaceable or highly sensitive financial records.',
      },
      {
        question: 'How do I reset my password?',
        answer:
          'Use the "Forgot password" link on the login page and follow the instructions in the email.',
      },
      {
        question: 'Is this free to use?',
        answer:
          'Yes, this is a free personal finance tool.',
      },
      {
        question: 'Do you have a mobile app?',
        answer:
          'There is no separate mobile app. For the best experience on a phone, add the website to your home screen and use it as a web app.',
      },
    ],
  },
];

export default function FaqPage() {
  return (
    <PublicLayout>
      <PublicPageTitle title="Frequently asked questions" lead="Common questions about Budgeting Dashboard." />

      <div className="mt-10 max-w-[48rem]">
        {FAQ_GROUPS.map((group) => (
          <section key={group.title} className="mt-8 first:mt-0">
            <h2 className="mb-1 text-sm font-medium text-primary-text">{group.title}</h2>
            <Accordion type="single" collapsible className="border-t border-border">
              {group.faqs.map((faq) => (
                <AccordionItem key={faq.question} value={faq.question} className="border-b border-border">
                  <AccordionTrigger className="py-4 text-left text-[1rem] font-normal hover:no-underline">{faq.question}</AccordionTrigger>
                  <AccordionContent className="max-w-[65ch] pb-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
                    {faq.answer}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </section>
        ))}
      </div>

      <section className="mt-12 max-w-[48rem]">
        <h2 className="text-[1.125rem] font-medium">Still have a question, a feature request or a bug?</h2>
        <p className="mt-1 text-[0.9375rem] text-muted-foreground">
          Write to the developer at{' '}
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            className="text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
          >
            {CONTACT_EMAIL}
          </a>
          .
        </p>
      </section>
    </PublicLayout>
  );
}
