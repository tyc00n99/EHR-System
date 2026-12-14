# DHS-3945 HCPCS Codes, Modifiers, Unit Rounding & POS Reference (MN 245D)

> **Verification Caveat:** Always cross-check active dollar rate caps, waiver-specific eligibility, and client-specific service lines against the current published **DHS-3945 (*Long-Term Services and Supports Service Rate Limits*)** PDF and the client's approved **MMIS Service Agreement (`SA`)**. Serialize modifiers on `837P SV1` in DHS order.

---

## Table 1: Chapter 245D HCBS Waiver Service Codes

| Service Name | 245D Tier (§ 245D.03) | HCPCS | Modifiers (DHS Order) | Unit Type | EVV Required? | Notes / Staffing Ratio / Remote Rules |
|---|---|---|---|---|---|---|
| **IHS with training, 1:1** | Intensive | `H2014` | `UC`, `U3` | 15 min | **Yes** | Individualized Home Supports w/ training (`1:1`) |
| **IHS with training, 1:2** | Intensive | `H2014` | `UC`, `UN`, `U3` | 15 min | **Yes** (Shared Care) | Shared IHS w/ training (`1:2`); `UP`/`UQ`/`UR`/`US` for larger groups |
| **IHS with training, 1:1 remote** | Intensive | `H2014` | `UC`, `U3`, `U4` | 15 min | Check payer/SA | Live two-way remote IHS w/ training |
| **IHS with training, daily** | Intensive | `H0043` | `UC`, `U3` | Daily | **Yes** | Per-diem IHS w/ training configuration (per SA) |
| **IHS without training, 1:1** | Basic | `S5135` | `UC` | 15 min | **Yes** | Individualized Home Supports w/o training (`1:1`) |
| **IHS without training, 1:2** | Basic | `S5135` | `UC`, `UN` | 15 min | **Yes** (Shared Care) | Shared IHS w/o training (`1:2`) |
| **IHS without training, 1:1 remote** | Basic | `S5135` | `UC`, `U4` | 15 min | Check payer/SA | Live two-way remote IHS w/o training |
| **IHS with family training, 1:1** | Intensive | `S5125` | `UC` | 15 min | **Yes** | Family training variant (`1:1`) |
| **IHS with family training, 1:2** | Intensive | `S5125` | `UC`, `UN` | 15 min | **Yes** (Shared Care) | Shared family training variant (`1:2`) |
| **IHS with family training, 1:1 remote** | Intensive | `S5125` | `UC`, `U4` | 15 min | Check payer/SA | Live two-way remote IHS w/ family training |
| **Individual Community Living Support (ICLS), in-person** | **Basic** (§ 245D.03, Subd. 1(b)) | `H2015` | `U3` | 15 min | **Yes** | Elderly Waiver (`§ 256S.13`) / AC active engagement & support |
| **ICLS, remote** | **Basic** (§ 245D.03, Subd. 1(b)) | `H2015` | `U4` | 15 min | Check payer/SA | Live two-way remote ICLS delivery |
| **Homemaker, cleaning only** | *Excluded from 245D if cleaning-only / 144A* | `S5130` | *(none)* | 15 min | No | General household cleaning/laundry only (verify license exemption vs 245D) |
| **Homemaker, home management** | Basic | `S5130` | `TF` | 15 min | No | Meal prep, shopping, household management, simple repairs |
| **Homemaker, w/ personal cares** | Basic | `S5130` | `TG` | 15 min | **Yes** | Household tasks plus assistance with ADLs (personal care) |
| **Homemaker, per diem** | Basic | `S5131` | *(per SA)* | Daily | Check payer/SA | Daily homemaker configuration where authorized |
| **Adult companion services (in-person)** | Basic | `S5135` | *(none)* | 15 min | No | EW/AC non-medical supervision & socialization (`UC` absent) |
| **Adult companion services (remote)** | Basic | `S5135` | `U5` | 15 min | No | Remote companion support (`U5` modifier) |
| **Night supervision (base / SA code)** | Basic | `S5135` | `UA` | 15 min | **Yes** | MMIS Service Agreements link under `S5135 UA`; check April 1, 2026 awake/asleep sub-modifiers below |
| **Night supervision, 1:1 awake** *(eff. 2026-04-01)* | Basic | `S5135` | `UA`, `U1` | 15 min | **Yes** | 1:1 awake overnight supervision |
| **Night supervision, 1:1 asleep** *(eff. 2026-04-01)* | Basic | `S5135` | `UA`, `U2` | 15 min | **Yes** | 1:1 asleep overnight supervision |
| **Night supervision, 1:2 awake** *(eff. 2026-04-01)* | Basic | `S5135` | `UA`, `UN`, `U1` | 15 min | **Yes** (Shared Care) | 1:2 awake overnight supervision |
| **Night supervision, 1:2 asleep** *(eff. 2026-04-01)* | Basic | `S5135` | `UA`, `UN`, `U2` | 15 min | **Yes** (Shared Care) | 1:2 asleep overnight supervision |
| **Respite care, in-home (15-min)** | Basic | `S5150` | *(none)* | 15 min | **Yes** | Short-term relief in client's home |
| **Respite care, in-home (daily)** | Basic | `S5151` | *(none)* | Daily | **Yes** | Per-diem in-home respite |
| **Respite care, out-of-home** | Basic | `S5150` | `UB` | 15 min | No | Out-of-home 15-min respite *(verify `H0045` / `TG` facility variants per SA)* |
| **Crisis respite (15-min)** | Intensive | `T1005` | *(none)* | 15 min | **Yes** | Behavioral/crisis short-term intervention |
| **Crisis respite, specialized staff** | Intensive | `T1005` | `TG` | 15 min | **Yes** | Specialized behavioral crisis respite |
| **Crisis respite, daily** | Intensive | `S9125` | *(none)* | Daily | **Yes** | Daily crisis respite |
| **24-hour emergency assistance** | Basic | `H2011` | *(none)* | 15 min | No | CADI / DD emergency response / intervention |
| **Positive support, by analyst** | Intensive | `H2019` | *(none)* | 15 min | No | Positive support behavioral analyst |
| **Positive support, by specialist** | Intensive | `H2019` | `TF` | 15 min | No | Positive support specialist |
| **Positive support, by professional** | Intensive | `H2019` | `TG` | 15 min | No | Positive support professional |
| **Day support services** | Intensive | `T2021` | `UC` | 15 min | No | Community-based day habilitation / support |
| **Prevocational services** | Intensive | `T2047` | *(none)* | 15 min | No | Work readiness & prevocational training |
| **Employment exploration** | Intensive | `T2019` | `U2` | 15 min | No | Career exploration |
| **Employment development, plan** | Intensive | `T2019` | `U1` | 15 min | No | Employment plan phase |
| **Employment development, find** | Intensive | `T2019` | `U8` | 15 min | No | Job finding phase |
| **Employment development** | Intensive | `T2019` | `U3` | 15 min | No | Standard employment development |
| **Employment support, individual** | Intensive | `T2019` | `U9` | 15 min | No | Ongoing `1:1` job coaching/support |
| **Employment support, group** | Intensive | `T2019` | `HQ` | 15 min | No | Group employment support |
| **Independent living skills (SILS), individual** | Intensive | `H2032` | `TG` | 15 min | No | BI / CADI `1:1` skills training |
| **Independent living skills (SILS), group** | Intensive | `H2032` | `HQ` | 15 min | No | Group independent living skills |

### Related Non-245D / Consumer-Directed MN EVV Codes (Reference Only)
- `T1019` (all applicable modifiers): **PCA / CFSS** personal care assistance (15-min, **EVV Required**, individual worker rendering ID required).
- `T2028` `U1`: **CDCS** (Consumer Directed Community Supports) personal assistance (15-min, **EVV Required**).
- `T2025`: **CSG** (Consumer Support Grant) personal assistance / FMS budget code (15-min, **EVV Required** when personal assistance).

---

## Table 2: DHS-3945 Modifier Dictionary

| Modifier | MN DHS Meaning |
|---|---|
| **`UC`** | Waiver service distinguisher (e.g., IHS under Waiver Reimagine, Day Support) |
| **`U1`** | Context-dependent: Night supervision **awake** (`S5135 UA U1`); Employment development **plan** phase (`T2019 U1`); CDCS personal assistance (`T2028 U1`) |
| **`U2`** | Context-dependent: Night supervision **asleep** (`S5135 UA U2`); Employment **exploration** (`T2019 U2`); Life sharing |
| **`U3`** | **With training** (`H2014`, `H0043`), **ICLS in-person** (`H2015 U3`), or **Employment development** (`T2019 U3`) |
| **`U4`** | **Delivered remotely** (live two-way communication — e.g., `H2014 UC U3 U4`, `S5135 UC U4`, `S5125 UC U4`, `H2015 U4`) |
| **`U5`** | **Adult companion, remote** (`S5135 U5`) |
| **`U8`** | Employment development, **find** phase (`T2019 U8`) |
| **`U9`** | Individual (`1:1`) employment support (`T2019 U9`) / Community Residential Setting (CRS) |
| **`UA`** | **Night supervision** (`S5135 UA`) |
| **`UB`** | **Out of home** (`S5150 UB`) |
| **`UN`** | **Staff ratio `1:2`** (Shared care — MUST NOT appear on a `1:1` visit) |
| **`UP`** | **Staff ratio `1:3`** (Shared care) |
| **`UQ`** | **Staff ratio `1:4`** (Shared care) |
| **`UR`** | **Staff ratio `1:5`** (Shared care) |
| **`US`** | **Staff ratio `1:6` or more** (Shared care) |
| **`HQ`** | **Group setting** (`T2019 HQ`, `H2032 HQ`) |
| **`TF`** | Intermediate level — Home management homemaker (`S5130 TF`) or Positive support specialist (`H2019 TF`) |
| **`TG`** | Complex / high level — Personal cares homemaker (`S5130 TG`), Specialized crisis respite (`T1005 TG`), Positive support professional (`H2019 TG`), or Individual ILS (`H2032 TG`) |

---

## Table 3: 15-Minute Unit Rounding Reference

Formula: `minutes < 8 ? 0 : Math.floor((minutes + 7) / 15)` (calculated from actual direct delivery time per Date of Service, capped by SA limits).

| Total Direct Minutes | Billable Units |
|---|---|
| `0 – 7` min | `0` units *(do not bill)* |
| `8 – 22` min | `1` unit (`0.25 h`) |
| `23 – 37` min | `2` units (`0.50 h`) |
| `38 – 52` min | `3` units (`0.75 h`) |
| `53 – 67` min | `4` units (`1.00 h`) |
| `68 – 82` min | `5` units (`1.25 h`) |
| `83 – 97` min | `6` units (`1.50 h`) |
| `98 – 112` min | `7` units (`1.75 h`) |
| `113 – 127` min | `8` units (`2.00 h`) |
| `473 – 487` min | `32` units (`8.00 h`) |

---

## Table 4: Place of Service (POS) Codes for 245D

| POS | Label | Typical 245D Usage |
|---|---|---|
| **`12`** | Home | Default for IHS, Homemaker, Night Supervision, In-Home Respite, and ICLS rendered in the client's private residence |
| **`99`** | Other Place of Service (Community) | Community-based 245D delivery (e.g., IHS community outings, Employment, Day Support, community ILS) |
| **Other (`11`, `02`, `10`, etc.)** | Clinic / Telehealth / Non-standard | Verify against payer & service manual before billing; unexpected POS commonly triggers `CO-5` |
