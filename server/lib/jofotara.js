// JoFotara (نظام الفوترة الوطني الأردني) — UBL 2.1 XML builder + submission client.
// Reference: ISTD JoFotara integration guide. Test every invoice type on the ISTD test environment before going live.
import crypto from 'node:crypto';
import { getSetting, one, round3 } from '../core/db.js';
import { branchEinvoice, setBranchEinvoice } from '../bootstrap.js';

const x = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const a = (n) => round3(n).toFixed(3);
const PAYMENT_DIGIT = { cash: '1', card: '1', cliq: '1', credit: '2' };

/**
 * Build the invoice (388) or credit note (381) XML.
 * @param inv full invoice (getInvoice)
 * @param opts { credit: {reason, original:{number, uuid, total}}, icv, uuid }
 */
export function buildInvoiceXML(inv, opts = {}) {
  const br = one('SELECT * FROM branches WHERE id = ?', [inv.branch_id]) || {};
  const biz = { ...getSetting('business'), name: br.name, tax_number: br.tax_number, city_code: br.city_code };
  const ecfg = branchEinvoice(inv.branch_id);
  const { rate, prices_include_tax } = getSetting('tax');
  const r = rate / 100;
  const isCredit = !!opts.credit;
  const typeName = `0${PAYMENT_DIGIT[inv.payment_method] || '1'}${ecfg.taxpayer_type || '2'}`; // e.g. 012 = local / cash / general sales
  const taxable = (ecfg.taxpayer_type || '2') !== '1'; // income-tax-only taxpayers issue without VAT lines

  // spread invoice-level discount over lines pro-rata, convert to tax-exclusive amounts
  const subtotalIncl = inv.lines.reduce((s, l) => s + l.qty * l.unit_price, 0) || 1;
  const invLevel = (inv.discount || 0) + (inv.points_discount || 0); // manual discount + loyalty points
  const invDisc = invLevel + inv.lines.reduce((s, l) => s + (l.discount || 0), 0);
  let sumExcl = 0, sumDisc = 0, sumTax = 0;
  const lines = inv.lines.map((l, i) => {
    const gross = l.qty * l.unit_price;
    const discIncl = (l.discount || 0) + invLevel * (gross / subtotalIncl);
    const unitExcl = taxable && prices_include_tax ? l.unit_price / (1 + r) : l.unit_price;
    const discExcl = taxable && prices_include_tax ? discIncl / (1 + r) : discIncl;
    const ext = round3(l.qty * unitExcl - discExcl);
    const tax = taxable ? round3(ext * r) : 0;
    sumExcl += round3(l.qty * unitExcl); sumDisc += round3(discExcl); sumTax += tax;
    return `
  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="PCE">${round3(l.qty)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="JO">${a(ext)}</cbc:LineExtensionAmount>${taxable ? `
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="JO">${a(tax)}</cbc:TaxAmount>
      <cbc:RoundingAmount currencyID="JO">${a(ext + tax)}</cbc:RoundingAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="JO">${a(ext)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="JO">${a(tax)}</cbc:TaxAmount>
        <cac:TaxCategory>
          <cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">S</cbc:ID>
          <cbc:Percent>${rate}</cbc:Percent>
          <cac:TaxScheme><cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5153">VAT</cbc:ID></cac:TaxScheme>
        </cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>` : ''}
    <cac:Item><cbc:Name>${x(l.description)}</cbc:Name></cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="JO">${a(unitExcl)}</cbc:PriceAmount>
      <cac:AllowanceCharge>
        <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
        <cbc:AllowanceChargeReason>DISCOUNT</cbc:AllowanceChargeReason>
        <cbc:Amount currencyID="JO">${a(discExcl)}</cbc:Amount>
      </cac:AllowanceCharge>
    </cac:Price>
  </cac:InvoiceLine>`;
  });
  sumExcl = round3(sumExcl); sumDisc = round3(sumDisc); sumTax = round3(sumTax);
  const payable = round3(sumExcl - sumDisc + sumTax);
  const issueDate = (inv.issued_at || inv.voided_at || new Date().toISOString()).slice(0, 10);
  const uuid = opts.uuid || crypto.randomUUID();
  const buyerIdScheme = inv.customer_type === 'company' && inv.customer_tax ? 'TN' : inv.customer_nid ? 'NIN' : null;
  const buyerId = buyerIdScheme === 'TN' ? inv.customer_tax : inv.customer_nid;

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">
  <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
  <cbc:ID>${x(isCredit ? inv.number + '-CN' : inv.number)}</cbc:ID>
  <cbc:UUID>${uuid}</cbc:UUID>
  <cbc:IssueDate>${issueDate}</cbc:IssueDate>
  <cbc:InvoiceTypeCode name="${typeName}">${isCredit ? '381' : '388'}</cbc:InvoiceTypeCode>
  <cbc:Note>${x(inv.notes || (isCredit ? 'إشعار دائن' : 'فاتورة'))}</cbc:Note>
  <cbc:DocumentCurrencyCode>JOD</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>JOD</cbc:TaxCurrencyCode>${isCredit ? `
  <cac:BillingReference>
    <cac:InvoiceDocumentReference>
      <cbc:ID>${x(opts.credit.original.number)}</cbc:ID>
      <cbc:UUID>${x(opts.credit.original.uuid)}</cbc:UUID>
      <cbc:DocumentDescription>${a(opts.credit.original.total)}</cbc:DocumentDescription>
    </cac:InvoiceDocumentReference>
  </cac:BillingReference>` : ''}
  <cac:AdditionalDocumentReference>
    <cbc:ID>ICV</cbc:ID>
    <cbc:UUID>${opts.icv}</cbc:UUID>
  </cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PostalAddress><cac:Country><cbc:IdentificationCode>JO</cbc:IdentificationCode></cac:Country></cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${x(biz.tax_number)}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${x(biz.name)}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>${buyerIdScheme ? `
      <cac:PartyIdentification><cbc:ID schemeID="${buyerIdScheme}">${x(buyerId)}</cbc:ID></cac:PartyIdentification>` : ''}
      <cac:PostalAddress>
        <cbc:PostalZone></cbc:PostalZone>
        <cbc:CountrySubentityCode>${x(biz.city_code || 'JO-AM')}</cbc:CountrySubentityCode>
        <cac:Country><cbc:IdentificationCode>JO</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${x(inv.customer_name || 'عميل نقدي')}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
    <cac:AccountingContact><cbc:Telephone>${x(inv.customer_phone || '')}</cbc:Telephone></cac:AccountingContact>
  </cac:AccountingCustomerParty>
  <cac:SellerSupplierParty>
    <cac:Party><cac:PartyIdentification><cbc:ID>${x(ecfg.income_source_sequence)}</cbc:ID></cac:PartyIdentification></cac:Party>
  </cac:SellerSupplierParty>${isCredit ? `
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode listID="UN/ECE 4461">10</cbc:PaymentMeansCode>
    <cbc:InstructionNote>${x(opts.credit.reason)}</cbc:InstructionNote>
  </cac:PaymentMeans>` : ''}
  <cac:AllowanceCharge>
    <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
    <cbc:AllowanceChargeReason>discount</cbc:AllowanceChargeReason>
    <cbc:Amount currencyID="JO">${a(sumDisc)}</cbc:Amount>
  </cac:AllowanceCharge>${taxable ? `
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="JO">${a(sumTax)}</cbc:TaxAmount>
  </cac:TaxTotal>` : ''}
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="JO">${a(sumExcl)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="JO">${a(payable)}</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="JO">${a(sumDisc)}</cbc:AllowanceTotalAmount>
    <cbc:PayableAmount currencyID="JO">${a(payable)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${lines.join('')}
</Invoice>`;
  return { xml, uuid, totals: { taxExclusive: sumExcl, discount: sumDisc, tax: sumTax, payable } };
}

export function nextICV(branchId) {
  const cfg = branchEinvoice(branchId);
  const icv = Number(cfg.next_icv || 1);
  setBranchEinvoice(branchId, { ...cfg, next_icv: icv + 1 });
  return icv;
}

export async function submitToJoFotara(xml, branchId) {
  const cfg = branchEinvoice(branchId);
  if (!cfg.client_id || !cfg.secret_key) throw Object.assign(new Error('بيانات الربط مع جوفوترة (Client ID / Secret Key) غير مضبوطة'), { status: 400 });
  const res = await fetch(cfg.endpoint || 'https://backend.jofotara.gov.jo/core/invoices/', {
    method: 'POST',
    headers: { 'Client-Id': cfg.client_id, 'Secret-Key': cfg.secret_key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ invoice: Buffer.from(xml, 'utf8').toString('base64') }),
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 2000) }; }
  return { ok: res.ok, status: res.status, body };
}
