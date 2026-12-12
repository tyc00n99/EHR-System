import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, type LegalSection } from "../legal-document";
import s from "../legal.module.css";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How EVVora collects, uses, shares and protects information, including protected health information handled for Minnesota 245D agencies.",
};

const UPDATED = "December 12, 2026";

const summary = (
  <ul>
    <li>We never sell data, and there are no ads or ad trackers in EVVora.</li>
    <li>Agencies own their records. For protected health information (PHI), the agency is the HIPAA covered entity and EVVora is its business associate under a Business Associate Agreement (BAA).</li>
    <li>The caregiver app reads location only at moments a caregiver acts: clock-in, clock-out and saving a note. It never tracks anyone between visits or in the background.</li>
    <li>PHI is never used to train AI models, ours or anyone else&apos;s.</li>
    <li>Clients exercise their HIPAA rights through their care agency. We help the agency answer them.</li>
  </ul>
);

const sections: LegalSection[] = [
  {
    id: "scope",
    title: "Scope and HIPAA roles",
    content: (
      <>
        <p>
          This policy explains how EVVora Health (&quot;EVVora&quot;, &quot;we&quot;, &quot;us&quot;) handles information through evvorahealth.com, the EVVora web application and the EVVora mobile apps (together, the &quot;Service&quot;). EVVora is software that
          licensed home and community-based services agencies in Minnesota, including providers licensed under Minnesota Statutes Chapter 245D, use for client records, service documentation, electronic visit verification (EVV),
          scheduling and Medicaid billing.
        </p>
        <p>We handle two kinds of information in two different roles.</p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Information</th>
                <th>Our role</th>
                <th>What governs it</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Business data</td>
                <td>Controller</td>
                <td>This policy. It covers website visitors, people who contact us, and the account and billing details of the agencies we serve.</td>
              </tr>
              <tr>
                <td>Protected health information</td>
                <td>Business associate</td>
                <td>The agency&apos;s Business Associate Agreement with us, HIPAA, and the agency&apos;s own notice of privacy practices. The agency is the covered entity.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          When an agency enters client records into EVVora, we process that information only on the agency&apos;s behalf and under its instructions, as the BAA and HIPAA (45 CFR Parts 160 and 164) allow. If this policy and a BAA differ
          about PHI, the BAA controls.
        </p>
      </>
    ),
  },
  {
    id: "collect",
    title: "Information we collect",
    content: (
      <>
        <div className={s.sub}>Agency and staff account data</div>
        <p>
          The agency creates every staff account. For each one we store the name, username or email, the role and the permissions that role carries, and a password hash (scrypt; we never store the password itself). Agencies also
          keep personnel records here: hire date, job title, rendering provider identifiers (NPI or UMPI), pay rate, training, orientation and background study dates, and the documents in the 245D personnel file. A staff Social
          Security number, where an agency records one, is encrypted field by field with AES-256-GCM and only its last four digits are shown.
        </p>

        <div className={s.sub}>Client and clinical records (PHI)</div>
        <p>
          Agencies enter or upload information about the people they serve, such as demographics, Minnesota Medicaid PMI number, waiver and county, diagnoses, contacts and guardians, service agreements and authorizations, support
          plan outcomes, daily service notes, medication administration records, documents, photos, client signatures and claims. A client&apos;s signing code is stored as a one-way hash for checking, plus an encrypted copy so authorized
          office staff can read it back to the client. Face ID or Touch ID signing uses a passkey: the biometric check happens on the client&apos;s own phone, and we receive only a public key and a signature, never a face or fingerprint.
        </p>

        <div className={s.sub}>EVV and location data</div>
        <p>
          Federal law (section 12006 of the 21st Century Cures Act) and Minnesota DHS require EVV for certain Medicaid home care services, including the date, time, place and person for each visit. To meet that requirement, the
          caregiver app reads the device&apos;s location only at these moments:
        </p>
        <ul>
          <li>when a caregiver clocks in,</li>
          <li>when a caregiver clocks out,</li>
          <li>when a caregiver saves a service note, as best-effort evidence of where it was written, and</li>
          <li>when a caregiver taps &quot;Check location&quot; on the clock screen, which reads the position once and does not store it.</li>
        </ul>
        <p>
          EVVora does not track location continuously, in the background, or between visits. If location is unavailable, the clock-in still goes through and the visit is flagged for office review. When a caregiver is offline, clock
          punches and draft notes are held in the app&apos;s on-device storage (IndexedDB) and sent automatically when the connection returns, after which the device copy is deleted. When an office user enters a visit by hand, the address
          typed is looked up with the U.S. Census Bureau geocoder to find its coordinates; only the address is sent.
        </p>

        <div className={s.sub}>Camera, photos and microphone</div>
        <ul>
          <li><strong>Camera and photos</strong> are used only when you choose to attach a document, upload a client or staff photo, or add a file to a message.</li>
          <li>
            <strong>Microphone</strong> is used only while you are actively dictating a note or recording a voice message, and stops when you stop. Depending on your browser, speech may be converted to text by the browser maker&apos;s own
            speech service (for example Apple in Safari, Google in Chrome) or by our transcription subprocessor.
          </li>
        </ul>

        <div className={s.sub}>Sign in with Google or Microsoft</div>
        <p>
          If your agency turns on Google or Microsoft sign-in, we request only basic identity: the <code>openid</code> and <code>email</code> scopes from Google, and <code>openid</code>, <code>email</code> and <code>profile</code> from
          Microsoft. We use the verified email only to match an account your agency already created; sign-in never creates an account. We do not request or read Gmail, Google Drive, Calendar, Contacts, Outlook or any other data. Our use
          of information received from Google APIs follows the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
            Google API Services User Data Policy
          </a>
          , including its Limited Use requirements.
        </p>

        <div className={s.sub}>Cookies, sessions and audit logs</div>
        <p>
          We use one strictly necessary session cookie, <code>ehr_session</code>, set as <code>HttpOnly</code>, <code>Secure</code> and <code>SameSite=Lax</code>, plus short-lived cookies during Google or Microsoft sign-in. We record
          failed sign-in attempts to lock accounts against password guessing. As HIPAA requires (45 CFR 164.312(b)), we keep an audit log of who viewed, created or changed records containing PHI and when. There are{" "}
          <strong>no third-party advertising cookies, cross-site trackers or analytics pixels</strong> in EVVora, and we do not sell or broker data.
        </p>

        <div className={s.sub}>Website and contact data</div>
        <p>
          When you email us or request a demo, we receive what you send, such as your name, work email and agency. Our servers also keep standard request logs (IP address, browser and time) for security and troubleshooting.
        </p>
      </>
    ),
  },
  {
    id: "use",
    title: "How we use information",
    content: (
      <>
        <p>We use information to:</p>
        <ul>
          <li>run the Service: client records, documentation, the medication record, scheduling, messaging and reports;</li>
          <li>verify visits and send EVV records to the state&apos;s EVV data aggregator on the agency&apos;s behalf;</li>
          <li>prepare payroll hours and Medicaid claims, and receive acknowledgments and remittances;</li>
          <li>secure accounts, prevent fraud and misuse, and keep the audit trail HIPAA requires;</li>
          <li>support agencies, answer questions and send service messages such as password resets; and</li>
          <li>meet legal obligations.</li>
        </ul>
        <p>We use PHI only as the BAA permits. We do not use it for marketing or advertising.</p>

        <div className={s.sub}>EVVora AI</div>
        <p>
          Some features use artificial intelligence: the EVVora AI assistant, reading uploaded documents (such as authorization letters, referral packets and training certificates), drafting a progress review from facts a caregiver
          marked, cleaning up dictation, and explaining claim denials. These features send only the information needed for the task to an enterprise AI provider acting as our subprocessor, under commercial terms that prohibit the
          provider from training its models on that data. <strong>Agency and client data is never used to train our own or any third-party AI model.</strong> AI output is always a draft: a person reviews it, and nothing an AI drafts
          is saved to a record or sent to a payer until a person accepts it.
        </p>
      </>
    ),
  },
  {
    id: "share",
    title: "How we share information",
    content: (
      <>
        <p>We do not sell personal information or PHI, and we do not share it for advertising. We share it only as follows.</p>

        <div className={s.sub}>At the agency&apos;s direction</div>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Recipient</th>
                <th>What and why</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>HHAeXchange</td>
                <td>Minnesota DHS&apos;s EVV data aggregator. Receives visit verification records the agency is required to submit.</td>
              </tr>
              <tr>
                <td>Waystar</td>
                <td>EDI clearinghouse. Carries 837 claims to MN–ITS and Minnesota managed care organizations and returns 999 and 277CA acknowledgments, 835 remittances and eligibility responses.</td>
              </tr>
              <tr>
                <td>Payers and the State</td>
                <td>Minnesota DHS, county lead agencies and managed care organizations, when the agency submits claims, records or reports to them.</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className={s.sub}>Service providers (subprocessors)</div>
        <p>We use a small number of providers to run the Service. Each is bound by written confidentiality and security obligations, and by a BAA wherever it stores or processes PHI.</p>
        <div className={s.tableWrap}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Category</th>
                <th>Purpose</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>Cloud hosting</td><td>Runs the web application.</td></tr>
              <tr><td>Managed database</td><td>Stores records and uploaded files, encrypted at rest.</td></tr>
              <tr><td>Enterprise AI</td><td>Powers EVVora AI features, with no training on customer data.</td></tr>
              <tr><td>Speech-to-text</td><td>Transcribes dictation and voice messages, when enabled.</td></tr>
              <tr><td>Email and text messaging</td><td>Sends password resets, sign-in links and client signing codes.</td></tr>
            </tbody>
          </table>
        </div>
        <p>A current list of subprocessors is available to customer agencies on request.</p>

        <div className={s.sub}>Legal and business reasons</div>
        <p>
          We may disclose information when the law requires it, such as a valid subpoena or court order, and for PHI only as HIPAA and the BAA allow. We may also disclose it to protect the rights, safety or property of people or of
          EVVora. If EVVora is part of a merger, acquisition or sale of assets, information may transfer under the same protections, and any BAA obligations go with it.
        </p>
      </>
    ),
  },
  {
    id: "security",
    title: "Security safeguards and breach notification",
    content: (
      <>
        <p>We protect information with administrative, physical and technical safeguards suited to PHI, including:</p>
        <ul>
          <li>TLS encryption for all traffic, with HTTP Strict Transport Security;</li>
          <li>encryption at rest for the database and stored files, and field-level AES-256-GCM encryption for the most sensitive values;</li>
          <li>role-based access, where each agency decides what each role can see and do, and caregivers, by default, see only the clients assigned to them;</li>
          <li>append-only audit logging of access to and changes in PHI;</li>
          <li>a strict Content Security Policy and other security headers;</li>
          <li>progressive lockout after repeated failed sign-ins, and sessions that expire; and</li>
          <li>least-privilege access to production systems for our own staff.</li>
        </ul>
        <p>
          No system is perfectly secure. If we discover a breach of unsecured PHI, we notify the affected agency without unreasonable delay, and as the BAA and the HIPAA Breach Notification Rule (45 CFR 164.400 to 164.414) require. The
          agency, as covered entity, then notifies individuals. We notify agencies and individuals of other security incidents as applicable law requires.
        </p>
      </>
    ),
  },
  {
    id: "retention",
    title: "Data retention and deletion",
    content: (
      <>
        <p>
          The agency decides how long its records are kept. Minnesota law and Medicaid program rules require agencies to keep service records for years (often five years or longer from the date of service), so EVVora is built to keep
          records rather than discard them. Corrections are recorded as new versions, and EVV records are never deleted.
        </p>
        <p>
          When an agency closes its account, it can export its records first. After the export window in our Terms of Service, we delete the agency&apos;s data from active systems, and backups age out on their normal schedule, unless
          the law requires us to keep something longer. Business data, such as contact and billing records, is kept as long as needed for the purposes in this policy and our legal obligations.
        </p>
      </>
    ),
  },
  {
    id: "rights",
    title: "Your privacy rights",
    content: (
      <>
        <div className={s.sub}>Clients, family members and guardians</div>
        <p>
          Your care agency controls your health records. To see, get a copy of, correct or get an accounting of disclosures of your records under HIPAA, contact your agency. If you contact us, we will direct you to your agency and help
          it answer your request.
        </p>
        <div className={s.sub}>Agency staff and website visitors</div>
        <p>
          You can ask to access, correct or delete the business data we hold about you, or to learn how we use it, including under the Minnesota Consumer Data Privacy Act and similar state laws where they apply. Email{" "}
          <a href="mailto:privacy@evvorahealth.com">privacy@evvorahealth.com</a>. We will verify your request and respond within the time the law allows. Staff accounts are controlled by your employer, so some changes, such as removing
          an account, go through your agency. We will not treat you differently for using these rights.
        </p>
      </>
    ),
  },
  {
    id: "children",
    title: "Children's privacy",
    content: (
      <p>
        EVVora is not directed to children, and children under 13 cannot create accounts. Agencies may serve minors. Their records are entered and managed only by licensed agencies, with the consent of a parent or legal guardian where
        the law requires it, and are protected as PHI under this policy and the agency&apos;s BAA.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Changes and contact information",
    content: (
      <>
        <p>
          We may update this policy as the Service or the law changes. We will post the new version here with a new &quot;Last updated&quot; date, and tell customer agencies in advance about material changes.
        </p>
        <p>
          EVVora Health
          <br />
          Minnesota, United States
          <br />
          Website: <Link href="/">evvorahealth.com</Link>
          <br />
          General questions: <a href="mailto:support@evvorahealth.com">support@evvorahealth.com</a>
          <br />
          Privacy requests: <a href="mailto:privacy@evvorahealth.com">privacy@evvorahealth.com</a>
        </p>
      </>
    ),
  },
];

export default function PrivacyPage() {
  return <LegalDocument title="Privacy Policy" updated={UPDATED} summary={summary} sections={sections} companion={{ href: "/terms", label: "Terms of Service" }} />;
}
