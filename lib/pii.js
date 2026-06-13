// lib/pii.js — strip personal contact details before anything is sent to an
// LLM. Grading/feedback never needs name, email, phone, or address, so we
// redact them. Pure function, unit-testable.

export function stripPII(text = "") {
  return String(text)
    // emails
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    // phone numbers (intl / spaced / parenthesised, 8+ digits)
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]")
    // URLs to personal profiles (linkedin/github/portfolio) — keep it generic
    .replace(/\bhttps?:\/\/\S+/gi, "[link]")
    // street addresses (number + words + street-type)
    .replace(/\b\d{1,5}\s+([A-Za-z][A-Za-z.]*\s){0,4}(street|st|road|rd|avenue|ave|lane|ln|boulevard|blvd|drive|dr|way|court|ct|place|pl)\b\.?/gi, "[address]")
    .replace(/\s{2,}/g, " ")
    .trim();
}
