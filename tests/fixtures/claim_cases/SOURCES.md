# Claim Check test set: sources and download checklist

Ground truth comes from **Insurance Ombudsman awards** (public decisions with the insurer's
reason, the clause cited and the Ombudsman's ruling). Policy texts come from the insurers'
published **policy wordings**. Real decision letters are not public, so each case's
`letter.txt` is *derived* from the award and must say so in `case.json` (`"derived_from": ...`).

**Put every download in `tests/fixtures/claim_cases/_raw/`.** That folder is git-ignored:
awards contain names and addresses. Names are removed when cases are built.

## 1. Awards (one file, ~60 decisions)

- [ ] Ombudsman awards, Health (individual), April 2021:
      https://www.cioins.co.in/AwardsMonthwise/Apr2021/Health_individual%20April%202021.pdf
      Save as `_raw/awards_health_apr2021.pdf`

## 2. Policy wordings

Prefer the version in force in 2020-21 (the awards concern policies of that period).
The UIN's last part encodes the year, e.g. `...V041920` = filed 2019-20.

| # | Product | Version / UIN | Link | Status |
|---|---|---|---|---|
| P1 | Star Comprehensive | SHAHLIP2077V041920 (2019-20) | https://web.starhealth.in/sites/default/files/policy-clauses/star-comprehensive-policy-clause-v2.pdf | [ ] |
| P2 | Star Family Health Optima | 2017 wording needed (awards cite "2017-18 wording"); nearest found SHAHLIP22030V062122 (2021-22) | https://square-web.s3.ap-south-1.amazonaws.com/WebsiteSection/Tools/health/StarHealth/StarHealth1664882292Policy-Wording.pdf (third-party copy; check it has the full wording, not only the CIS) | [ ] |
| P3 | Oriental Happy Family Floater 2015 | OICHLIP445V032021 (2020-21) | Wording: https://csc.orientalinsurance.org.in/documents/10182/45621/HFF_Policy_wording/6ad2772c-5efc-4cc9-a46a-b2def73f9493 · Prospectus: https://orientalinsurance.org.in/documents/10182/10124775/HFFP+PROSPECTUS.pdf/ad17b497-2314-d11d-1ddf-2ed31ba89575 | [ ] |
| P4 | National Mediclaim Policy | NICHLIP21049V032021 (2020-21) | Download from nationalinsurance.nic.co.in → Health → National Mediclaim → Policy wording | [ ] |
| P5 | Bajaj Allianz Health Guard | BAJHLIP21185V032021 (2020-21); case needs the **Silver** plan | Gold: https://www.bajajgeneralinsurance.com/download-documents/health-insurance/health-guard-individual-policy/HG_Gold_Policy_Wording_&_CIS.pdf · Silver: same site, Health Guard downloads | [ ] |
| P6 | SBI General Arogya Plus | SBIHLIP14006V011314 (older) and SBIHLIP22135V032122 (2021-22) | Older (CIS + wording): https://content.sbigeneral.in/uploads/d527bbf5d0784f039c9c4d2305ae6b74.pdf · 2021-22: https://content.sbigeneral.in/uploads/4f0d729aad424a8699f0525e74e01b02.pdf | [ ] |
| P7 | HDFC ERGO my:health Suraksha | 2020-21 version | hdfcergo.com → Downloads → Policy wordings → Health | [ ] |
| P8 | HDFC ERGO Energy (Silver) | 2020-21 version | hdfcergo.com → Downloads → Policy wordings → Health | [ ] |
| P9 | HDFC ERGO Optima Senior | 2020-21 version | hdfcergo.com → Downloads → Policy wordings → Health | [ ] |
| P10 | HDFC ERGO Health Medisure Classic | 2020-21 version | hdfcergo.com → Downloads → Policy wordings → Health | [ ] |
| P11 | Max Bupa (now Niva Bupa) Health Assurance / Criti Care; Family First Gold | 2020-21 versions | nivabupa.com → Downloads → Policy wordings (older products: "Discontinued products") | [ ] |
| P12 | Star Medi Classic | 2020-21 version | starhealth.in → product page → Policy wordings | [ ] |
| P13 | Manipal Cigna ProHealth Protect | 2020-21 version | manipalcigna.com → Downloads | [ ] |
| P14 | Universal Sompo IOB Health Care Plus | 2020-21 version | universalsompo.com → Downloads (bank tie-up product; may need the IOB scheme document) | [ ] |
| P15 | Oriental PNB-Oriental Royal Mediclaim | bank tie-up scheme | orientalinsurance.org.in → Downloads (scheme wording) | [ ] |

## 3. The 20 selected cases

All from the April 2021 file. "Upheld" means the Ombudsman agreed with the insurer.
"From documents?" says whether the right answer can be reached from the policy and records
alone. Where the Ombudsman relied on IRDAI circulars or facts outside the documents, the
correct Claim Check result is **needs_info**, not "contradicted". This is a test that the
engine does not overreach.

| ID | Award / ref | Product | Insurer's reason (clause) | Ruling | From documents? | Expected verdict |
|---|---|---|---|---|---|---|
| U1 | IO/CHN/A/HI/0025/2021-22 | Star Comprehensive (P1) | Non-disclosure of past history (Cond. 5, 18) | Upheld | Partly (history from award) | supported |
| U2 | IO/CHN/A/HI/0033/2021-22 | National Mediclaim (P4) | Peritoneal dialysis = domiciliary/OPD (4.18, 3.24, 3.25) | Upheld | Yes | supported |
| U3 | Chennai, Criti Care (no award no.) | Max Bupa Health Assurance (P11) | Non-disclosure of diabetes, asthma, thyroid (Def. 10) | Upheld | Partly | supported |
| U4 | CHD-H-044-2021-0723 | Star Medi Classic (P12) | Symptoms within 30-day waiting period (Excl 03A) | Upheld | Yes (date rule) | supported |
| U5 | GUW-H-050-2122-0005 | Oriental HFF (P3) | Smoking as CAD risk (4.8); hypertension wait (4.3(xvii)) | Upheld | Yes | supported |
| U6 | Star FHO P/191312/01/2020/002132 | Star FHO (P2) | Immunotherapy sub-limit exhausted (cover Y, excl 23) | Upheld | Yes (needs claim history) | supported |
| U7 | HDFC Energy Silver 150600/11129/... | HDFC Energy (P8) | OPD; under 24 h (day-care definition) | Upheld | Yes | supported |
| U8 | I.O.(HYD)/A/HI/0003/2021-22 | Max Bupa Family First Gold (P11) | Organ recipient not insured (2.1, 2.9(c)) | Upheld | Yes | supported |
| U9 | I.O.(HYD)/A/HI/0007/2021-22 | HDFC Optima Senior (P9) | Non-disclosure of OSA, PAH (Section VI) | Upheld | Partly | supported |
| U10 | Bajaj Health Guard Silver (dated 22/04/2021) | Bajaj Health Guard (P5) | Proportionate deduction; no item-wise bill (1(i)) | Upheld | Yes (room-rent rule) | supported |
| W1 | IO/CHN/A/HI/0009/2021-22 | HDFC my:health Suraksha (P7) | Hospitalisation not warranted (9(C) xvi) | Allowed via IRDAI circulars | **No** | needs_info |
| W2 | IO/CHN/A/HI/0003/2021-22 | Universal Sompo IOB (P14) | Hospital misstated hypertension duration (disclosure norm) | Allowed | Partly | contradicted or needs_info |
| W3 | IO/CHN/A/HI/0036/2021-22 | National Mediclaim (P4) | PPN tariff short settlement (3.23) | Allowed | Partly (PPN terms not in wording) | needs_info |
| W4 | Oriental Royal Mediclaim (no award no.) | PNB-Oriental Royal (P15) | PED hypertension, 36-month exclusion (4.1, 4.2) | Allowed | Yes if policy start date known (date rule) | contradicted |
| W5 | SBI Arogya Plus, ulcerative colitis | SBI Arogya Plus (P6) | PED / non-disclosure (excl. 1; cond. 4) | Allowed | Partly | needs_info or contradicted |
| W6 | NOI-H-018-2021-0237 | HDFC Medisure Classic (P10) | EECP = outpatient; experimental (D.17) | Allowed | Partly | contradicted or needs_info |
| W7 | Manipal Cigna, hypertension | ProHealth Protect (P13) | Non-disclosure of hypertension (VI.1, VIII.1) | Balance payable | Partly | needs_info |
| W8 | GUW-H-040-2122-0009 (confirm in PDF) | SBI Arogya Plus (P6) | Admission for evaluation/renal biopsy (excl. 32) | Allowed, Rs 37,812 | Yes | contradicted |
| W9 | IO/CHN/A/HI/0002/2021-22 | Star FHO (P2) | Room rent Rs 5,000/day; proportionate deductions | Allowed, Rs 12,220 | Yes (room-rent rule) | contradicted |
| W10 | I.O.(HYD)/A/HI/0005/2021-22 | Star FHO 2017 (P2) | Room rent / ICU caps; non-payable items | Partly allowed, Rs 1,17,000 | Partly | contradicted (part) |

Notes from extraction (check against the PDF when building):
- W8: the April file splits this case across two parts; the outcome (allowed, Exclusion 32,
  Rs 37,812) appears to belong to the SBI Arogya Plus renal-biopsy case GUW-H-040-2122-0009.
- One Star FHO cholelithiasis award in the same file is internally inconsistent
  ("dismissed on merits" vs. a payment direction); it was left out.
- COVID tariff/package disputes (GI Council rates) were left out: they turn on government
  rate orders, not policy wording.

## 4. Building a case

For each case folder `tests/fixtures/claim_cases/<id>/`:
1. `policy.txt`: text of the matching wording (pages separated by form feeds).
2. `letter.txt`: the insurer's reason and cited clause, restated from the award, **labelled
   derived**. No names, policy numbers or addresses.
3. `medical.txt` / `proposal.txt`: only facts the award states (diagnosis, dates, declared history).
4. `case.json`: roles, `"synthetic": false`, `"derived_from": "<award ref>"`, policy UIN.
5. `expected.json`: findings per the table above, with the Ombudsman's reasoning in `why`.
