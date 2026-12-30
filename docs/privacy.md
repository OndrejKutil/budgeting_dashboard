# Data protection: internal records

The public texts are [PrivacyPage.tsx](../src/frontend/src/pages/PrivacyPage.tsx) and
[TermsPage.tsx](../src/frontend/src/pages/TermsPage.tsx). **When a change adds a kind of personal data
or sends data to a new service, update the policy and the table below in the same pull request.**

## Record of processing (GDPR Art. 30)

Controller: Ondřej Kutil, me@ondrejkutil.com. No data protection officer.

| Activity | Whose data | What | Legal basis | Recipients | Kept for |
| --- | --- | --- | --- | --- | --- |
| Accounts and sign-in | Users | Email, name, password hash, OAuth profile, sign-in history, IP, browser | Contract; legitimate interest (security) | Supabase, Google, GitHub | Until account deletion; sign-in history until removed by hand |
| Budgeting | Users; people named in shared costs or notes | Finances entered, names, account number | Contract; legitimate interest (others) | Supabase, Render | Until deleted |
| Imports with AI | Users; people named in a screenshot | Screenshot, merchants, categories | Contract | Groq (US, SCCs) | Not stored by us |
| Trading212 sync | Users | API key (encrypted), portfolio | Contract | Trading212 | Until disconnect or deletion |
| Connected AI apps | Users | What the user asks for | Contract | The app's provider | Theirs |
| Logs and error alerts | Users, visitors | User ids, IP, error text in logs; only error kinds go to ntfy | Legitimate interest | Render, Cloudflare, ntfy (no personal data) | Providers' retention |
| Backups | Users | Full database | Legitimate interest | None (Raspberry Pi at home) | About 12 months |
| Email | Senders | Messages | Legitimate interest | Zoho (EU) | As needed |

Safeguards: row-level security, encrypted Trading212 keys, TLS, rate limiting, optional encrypted
backups ([docs/scripts](scripts/README.md#encrypting-backups)).

## If data leaks or is lost (GDPR Art. 33 and 34)

1. **Stop it.** Rotate the exposed keys (Supabase, API, job secret, encryption key), block the access,
   take the service down if needed.
2. **Write down** when you noticed, what happened, whose and which data, and what you did. Keep this
   even when nothing needs reporting.
3. **Within 72 hours** of noticing, report to [ÚOOÚ](https://uoou.gov.cz) (data box or signed email),
   unless it is unlikely to harm anyone. Report what you know and add the rest later.
4. **If the risk to people is high** (logins, account numbers or finances exposed), tell the affected
   users by email without delay: what happened, what it means for them, what to do.

## When someone asks about their data

Answer within one month. Export: the profile page covers transactions; take the rest from the
database, filtered by their user id. Sign-in history of a deleted account:
`delete from auth.audit_log_entries where payload->>'actor_id' = '<user id>';`
