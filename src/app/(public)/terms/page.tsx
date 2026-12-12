import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, type LegalSection } from "../legal-document";
import s from "../legal.module.css";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "The terms for using EVVora, the records, EVV and billing platform for Minnesota 245D home and community-based services agencies.",
};

const UPDATED = "December 12, 2026";

const summary = (
  <ul>
    <li>You own your agency&apos;s data. We keep it safe and give it back when you leave.</li>
    <li>EVVora is a workflow tool. It is not medical, legal or billing advice, and it does not guarantee that a payer will pay.</li>
    <li>Review every AI draft, EVV record and claim before you sign or submit it. Your agency stays responsible for care and for what it bills.</li>
    <li>Protected health information is covered by a Business Associate Agreement (BAA). Don&apos;t put real client data in EVVora until one is signed.</li>
    <li>Minnesota law governs these terms.</li>
  </ul>
);

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "Agreement, eligibility and agency authority",
    content: (
      <>
        <p>
          These Terms of Service (&quot;Terms&quot;) are an agreement between EVVora Health (&quot;EVVora&quot;, &quot;we&quot;, &quot;us&quot;) and the organization that subscribes to EVVora (the &quot;Agency&quot;). They govern the EVVora
          website, web application and mobile apps (the &quot;Service&quot;). If the Agency signs an order form or master agreement with us, that document controls where it differs from these Terms.
        </p>
        <p>
          EVVora is a business-to-business service for licensed home care and home and community-based services providers, including agencies licensed under Minnesota Statutes Chapter 245D, and their authorized staff. The person who
          accepts these Terms for an Agency confirms they have authority to bind it. Staff use the Service under the Agency&apos;s subscription and must follow these Terms.
        </p>
        <p>
          The Agency&apos;s administrators create staff accounts, decide what each role can do, and must remove access promptly when someone leaves or no longer needs it. The Agency is responsible for activity in its accounts.
        </p>
      </>
    ),
  },
  {
    id: "baa",
    title: "HIPAA and the Business Associate Agreement",
    content: (
      <>
        <p>
          Using the Service with protected health information (&quot;PHI&quot;) requires a signed EVVora Business Associate Agreement. Under it the Agency is the covered entity and EVVora is its business associate. If these Terms and the
          BAA conflict about PHI, the BAA controls.
        </p>
        <p>
          Demo, trial and evaluation workspaces are for sample data. The Agency agrees not to enter real client information into them until a BAA is in place. Our{" "}
          <Link href="/privacy">Privacy Policy</Link> describes how we handle information.
        </p>
      </>
    ),
  },
  {
    id: "scope",
    title: "Platform scope, clinical responsibility and human review",
    content: (
      <>
        <p>
          EVVora is software for documentation, scheduling, electronic visit verification (EVV), payroll preparation and claims. EVVora is <strong>not a healthcare provider, not legal counsel and not a guarantor of billing</strong>. Rules
          and checks built into the Service (such as authorization limits, orientation requirements, service codes and EVV checks) help the Agency, but they do not replace its own judgment or its duty to follow the law.
        </p>
        <div className={s.sub}>Human review is required</div>
        <p>The Agency and its staff remain solely responsible for:</p>
        <ul>
          <li>the care they provide and their compliance with Chapter 245D, licensing rules and Medicaid program requirements;</li>
          <li>checking service codes, units, modifiers, rates and authorizations before submitting claims;</li>
          <li>confirming that visit times, locations and EVV records are accurate;</li>
          <li>reviewing and editing everything EVVora AI produces (note drafts, summaries, briefings, document readings and denial suggestions) before signing, filing or submitting it to anyone; and</li>
          <li>the content of every note, record and claim they sign or submit.</li>
        </ul>
        <p>AI output can be wrong or incomplete. Nothing EVVora AI drafts is saved or sent until a person accepts it.</p>
      </>
    ),
  },
  {
    id: "use",
    title: "Accounts, security and acceptable use",
    content: (
      <>
        <p>Each person uses their own account and keeps their password, signing methods and devices secure. Tell us right away at support@evvorahealth.com if you suspect unauthorized access. You must not:</p>
        <ul>
          <li>share credentials, or let anyone else clock in, sign or document under your account;</li>
          <li>enter a client&apos;s signing code for them, or sign on a client&apos;s behalf without the authority to do so;</li>
          <li>spoof GPS or device location, or falsify visit times, notes, medication records or any other record;</li>
          <li>submit claims you know or should know are false, or otherwise break laws on Medicaid fraud, waste and abuse, HIPAA, or privacy;</li>
          <li>reverse engineer, copy or resell the Service, or scrape it with automated tools;</li>
          <li>upload malware, probe or test our security without written permission, or disrupt the Service; or</li>
          <li>use the Service for anyone other than the Agency and the people it serves.</li>
        </ul>
        <p>We may suspend access that threatens the Service, other customers or the people they serve, and we will tell the Agency promptly.</p>
      </>
    ),
  },
  {
    id: "mobile",
    title: "Mobile apps and offline use",
    content: (
      <>
        <p>
          Caregivers use the EVVora app on iOS and Android, or the web app on a phone. EVV requires location at clock-in and clock-out, so caregivers should allow location access when asked. If a visit is recorded offline, the caregiver
          should reconnect and let it sync promptly, because a visit that has not synced has not reached the Agency or the state.
        </p>
        <p>
          The apps are licensed, not sold, for use with the Service. If you downloaded an app from the Apple App Store or Google Play, these Terms are between you and EVVora, not Apple or Google. Apple and Google have no duty to maintain
          or support the app, are not responsible for claims about it, and are third-party beneficiaries of these Terms with the right to enforce them. Your use must also follow the store&apos;s own terms.
        </p>
      </>
    ),
  },
  {
    id: "integrations",
    title: "Third-party services",
    content: (
      <>
        <p>
          The Service connects to systems that others run, including the Minnesota DHS EVV data aggregator (HHAeXchange), the Waystar clearinghouse, MN–ITS, managed care organizations, and Google or Microsoft sign-in. Their availability,
          rules, formats and decisions belong to them. EVVora is not responsible for their outages or changes, and <strong>does not guarantee that any claim will be accepted or paid</strong>. Some integrations need the Agency&apos;s own
          enrollment, credentials or agreements with those parties.
        </p>
      </>
    ),
  },
  {
    id: "ownership",
    title: "Ownership of data and intellectual property",
    content: (
      <>
        <p>
          <strong>The Agency owns all of its data</strong>, including staff and client records and everything it uploads (&quot;Agency Data&quot;). The Agency gives EVVora permission to host, process and transmit Agency Data only to
          provide the Service, as these Terms and the BAA allow.
        </p>
        <p>
          EVVora owns the Service, including its software, design, documentation and trademarks. We grant the Agency a non-exclusive, non-transferable right to use the Service during its subscription. If you send us feedback, we may use
          it without owing you anything.
        </p>
        <p>
          We may create and use data that has been de-identified under the HIPAA Safe Harbor method (45 CFR 164.514(b)), combined with other data, and cannot identify any person or Agency, only to operate, secure and improve the Service.
          We never sell Agency Data or use it to train AI models.
        </p>
      </>
    ),
  },
  {
    id: "fees",
    title: "Subscriptions, fees, beta features and termination",
    content: (
      <>
        <p>
          Fees are set out on our pricing page or in the Agency&apos;s order form and are billed monthly in advance unless agreed otherwise. Fees do not include taxes. If an invoice is more than 30 days overdue, we may suspend the Service
          after giving written notice and at least 10 days to pay. Suspension does not delete data.
        </p>
        <p>
          We may offer beta or preview features. They are provided as they are, may change or end, and may be less reliable than the rest of the Service.
        </p>
        <p>
          Either party may end the subscription as the order form allows, or, if there is none, with 30 days&apos; written notice. Either party may end it immediately if the other materially breaches these Terms and does not fix the breach
          within 30 days of notice. After termination, the Agency has <strong>30 days to export its data</strong>, after which we delete it as described in our Privacy Policy, unless the law requires us to keep it longer. Sections that by
          their nature should survive termination do so.
        </p>
      </>
    ),
  },
  {
    id: "liability",
    title: "Warranties, disclaimers, liability and indemnification",
    content: (
      <>
        <p>
          We will provide the Service in a professional manner and maintain the safeguards described in our Privacy Policy and the BAA. Apart from that, <strong>the Service is provided &quot;as is&quot; and &quot;as available&quot;</strong>
          , and we disclaim all other warranties, including merchantability, fitness for a particular purpose and non-infringement. We do not promise that the Service will be uninterrupted or error-free, or that any claim will be paid.
        </p>
        <div className={s.sub}>Confidentiality</div>
        <p>Each party will protect the other&apos;s non-public information with reasonable care and use it only for this agreement.</p>
        <div className={s.sub}>Indemnification</div>
        <p>
          The Agency will defend and indemnify EVVora against third-party claims arising from the care it provides, claims it submits, records it creates, unlawful billing, or data it enters without the right to do so. EVVora will defend
          and indemnify the Agency against third-party claims that the Service infringes their intellectual property.
        </p>
        <div className={s.sub}>Limitation of liability</div>
        <p>
          To the extent the law allows, neither party is liable for indirect, incidental, special, consequential or punitive damages, or for lost profits or revenue, including payments a payer denies or recoups. Each party&apos;s total
          liability under these Terms is limited to the fees the Agency paid EVVora in the 12 months before the event giving rise to the claim. These limits do not apply to the Agency&apos;s payment obligations or indemnification duties,
          and any different terms in the BAA control for PHI.
        </p>
      </>
    ),
  },
  {
    id: "law",
    title: "Governing law and disputes",
    content: (
      <p>
        These Terms are governed by the laws of the State of Minnesota, without regard to its conflict-of-laws rules. Before starting any formal claim, the parties will try in good faith for 30 days to resolve the dispute informally.
        Any lawsuit will be brought in the state or federal courts located in Hennepin County, Minnesota, and both parties consent to their jurisdiction.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Changes and contact information",
    content: (
      <>
        <p>
          We may update these Terms. We will post the new version here with a new &quot;Last updated&quot; date and give customer Agencies at least 30 days&apos; notice of material changes. Continued use after a change takes effect means
          the Agency accepts it.
        </p>
        <p>
          EVVora Health
          <br />
          Minnesota, United States
          <br />
          Website: <Link href="/">evvorahealth.com</Link>
          <br />
          Email: <a href="mailto:support@evvorahealth.com">support@evvorahealth.com</a>
        </p>
      </>
    ),
  },
];

export default function TermsPage() {
  return <LegalDocument title="Terms of Service" updated={UPDATED} summary={summary} sections={sections} companion={{ href: "/privacy", label: "Privacy Policy" }} />;
}
