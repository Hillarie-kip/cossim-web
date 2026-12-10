"use client";

import { COUNTRY_CODES, DEFAULT_COUNTRY, countryByIso, detectCountry } from "@/constants/countryCodes";

/**
 * Sign-in / forgot-password field: a country-code picker with a phone number,
 * or (after "Use email instead") an email address.
 * Typing a number that starts with "+" or "00" switches the picker to that country.
 */

export const emptyLoginValue = () => ({ mode: "phone", country: DEFAULT_COUNTRY, phone: "", email: "" });

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * What to send to the API for the field's value:
 *  - login:       what the user typed (phone or email)
 *  - countryCode: picked dialling code, e.g. "+254" (phone only)
 *  - phoneNumber: local form, e.g. "0720968729", for APIs that do not read login/countryCode yet
 */
export const toLoginPayload = (value) => {
  if (value.mode === "email") {
    const email = value.email.trim();
    const valid = EMAIL_PATTERN.test(email);
    return { valid, error: valid ? "" : "Enter a valid email address.", login: email, countryCode: "", phoneNumber: "" };
  }
  const { dial } = countryByIso(value.country);
  const typed = value.phone.trim();
  const digits = typed.replace(/\D/g, "");
  const international = typed.startsWith("+") || typed.startsWith("00");
  const national = international ? digits.replace(/^00/, "").slice(dial.length) : digits.replace(/^0+/, "");
  // No upper limit: international numbers can be longer than a Kenyan 10-digit number.
  const valid = national.length >= 6;
  return { valid, error: valid ? "" : "Enter a valid phone number.", login: typed, countryCode: `+${dial}`, phoneNumber: `0${national}` };
};

/**
 * showCountry={false} hides the country picker (sign-in). The number is still sent
 * with Kenya (+254) by default, and typing "+44…" / "0044…" still picks that country,
 * so both "0720…" and "+254720…" work.
 */
export default function PhoneOrEmailInput({ id, value, onChange, disabled = false, showCountry = true }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const phoneMode = value.mode !== "email";

  const changePhone = (phone) => {
    const detected = detectCountry(phone);
    set(detected ? { phone, country: detected.iso } : { phone });
  };

  return (
    <div className="form-login">
      <label className="form-label" htmlFor={id}>{phoneMode ? "Phone number" : "Email address"}</label>
      {phoneMode ? (
        <div className="input-group">
          {showCountry && <select
            className="form-select"
            aria-label="Country code"
            style={{ flex: "0 0 auto", width: 190 }}
            value={value.country}
            onChange={(event) => set({ country: event.target.value })}
            disabled={disabled}
          >
            {COUNTRY_CODES.map(({ iso, name, dial }) => (
              <option key={iso} value={iso}>{name} (+{dial})</option>
            ))}
          </select>}
          <input
            id={id}
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            className="form-control"
            placeholder={!showCountry || value.country === DEFAULT_COUNTRY ? "0720 968 729" : "Phone number"}
            value={value.phone}
            onChange={(event) => changePhone(event.target.value)}
            disabled={disabled}
            required
          />
        </div>
      ) : (
        <input
          id={id}
          type="email"
          autoComplete="username"
          className="form-control"
          placeholder="name@example.com"
          value={value.email}
          onChange={(event) => set({ email: event.target.value })}
          disabled={disabled}
          required
        />
      )}
      <button
        type="button"
        className="btn btn-link btn-sm p-0 mt-2"
        onClick={() => set({ mode: phoneMode ? "email" : "phone" })}
        disabled={disabled}
      >
        {phoneMode ? "Use email instead" : "Use phone number instead"}
      </button>
    </div>
  );
}
