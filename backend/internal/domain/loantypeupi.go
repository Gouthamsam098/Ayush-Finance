package domain

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// LoanTypeUPI is the UPI ID (and the payee name UPI apps show) that borrowers
// of one loan type pay to.
type LoanTypeUPI struct {
	LoanType  LoanType
	PayeeVPA  string
	PayeeName string
}

// LoanTypeUPIInput is one row of the admin's settings form, before validation.
type LoanTypeUPIInput struct {
	PayeeVPA  string
	PayeeName string
}

// UPILoanTypes is every loan type, in the order the Settings form shows them.
// The portal offers UPI per type when that row is configured (at least one required).
var UPILoanTypes = []LoanType{
	LoanDailyCollection, LoanDailyInterest, LoanMonthlyInterest, LoanFlexible, LoanVehicle, LoanProperty,
}

// upiVPAPattern is an NPCI-style UPI ID, user@psp — the same rule as the
// frontend (src/lib/loanTypeUpi.ts UPI_VPA_PATTERN) and the DB CHECK.
var upiVPAPattern = regexp.MustCompile(`^[a-z0-9._-]{2,256}@[a-z]{2,}$`)

// NormalizeUPIVPA trims and lowercases a UPI ID (UPI IDs are case-insensitive).
func NormalizeUPIVPA(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func validateUPIVPA(vpa string) string {
	switch {
	case vpa == "":
		return "UPI ID is required"
	case len(vpa) > 256:
		return "UPI ID is too long"
	case !upiVPAPattern.MatchString(vpa):
		return "Enter a valid UPI ID (e.g. name@ybl)"
	}
	return ""
}

func validatePayeeName(name string) string {
	n := utf8.RuneCountInString(name)
	switch {
	case n == 0:
		return "Payee name is required"
	case n < 2:
		return "Payee name is too short"
	case n > 80:
		return "Payee name is too long"
	case strings.IndexFunc(name, unicode.IsControl) >= 0:
		return "Payee name contains invalid characters"
	}
	return ""
}

// ValidateLoanTypeUPIs checks admin settings: each loan type is either unset
// (both VPA and payee name blank) or fully valid. At least one type must be
// configured. Field errors are keyed "<LOAN_TYPE>.payee_vpa" /
// "<LOAN_TYPE>.payee_name". Returns rows to save (normalised) and types to
// clear from storage, in UPILoanTypes order for saves.
func ValidateLoanTypeUPIs(in map[LoanType]LoanTypeUPIInput) (save []LoanTypeUPI, clear []LoanType, err error) {
	fields := map[string]string{}
	known := map[LoanType]bool{}
	save = make([]LoanTypeUPI, 0, len(UPILoanTypes))
	clear = make([]LoanType, 0, len(UPILoanTypes))
	for _, t := range UPILoanTypes {
		known[t] = true
		row := in[t]
		vpa := NormalizeUPIVPA(row.PayeeVPA)
		name := strings.TrimSpace(row.PayeeName)
		if vpa == "" && name == "" {
			clear = append(clear, t)
			continue
		}
		if msg := validateUPIVPA(vpa); msg != "" {
			fields[string(t)+".payee_vpa"] = msg
		}
		if msg := validatePayeeName(name); msg != "" {
			fields[string(t)+".payee_name"] = msg
		}
		save = append(save, LoanTypeUPI{LoanType: t, PayeeVPA: vpa, PayeeName: name})
	}
	for t := range in {
		if !known[t] {
			fields[string(t)] = "Unknown loan type"
		}
	}
	if len(fields) > 0 {
		return nil, nil, NewValidation("Complete every field for loan types you started, or clear those rows.", fields)
	}
	if len(save) == 0 {
		return nil, nil, NewValidation("Add UPI details for at least one loan type.", map[string]string{})
	}
	return save, clear, nil
}
