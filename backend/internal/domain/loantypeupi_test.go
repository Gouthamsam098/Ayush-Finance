package domain

import (
	"strings"
	"testing"
)

func fullUPIInput() map[LoanType]LoanTypeUPIInput {
	in := map[LoanType]LoanTypeUPIInput{}
	for _, t := range UPILoanTypes {
		in[t] = LoanTypeUPIInput{PayeeVPA: "anush." + strings.ToLower(string(t[:3])) + "@ybl", PayeeName: "Anush Finserv"}
	}
	return in
}

func TestValidateLoanTypeUPIsAcceptsAndNormalises(t *testing.T) {
	in := fullUPIInput()
	in[LoanVehicle] = LoanTypeUPIInput{PayeeVPA: "  Anush.Vehicle@OKAXIS ", PayeeName: "  Anush Vehicle  "}
	save, clear, err := ValidateLoanTypeUPIs(in)
	if err != nil {
		t.Fatalf("valid settings refused: %v", err)
	}
	if len(save) != len(UPILoanTypes) {
		t.Fatalf("got %d rows to save, want %d", len(save), len(UPILoanTypes))
	}
	if len(clear) != 0 {
		t.Fatalf("got %d to clear, want 0", len(clear))
	}
	for i, r := range save {
		if r.LoanType != UPILoanTypes[i] {
			t.Errorf("row %d is %s, want %s (form order)", i, r.LoanType, UPILoanTypes[i])
		}
		if r.LoanType == LoanVehicle && (r.PayeeVPA != "anush.vehicle@okaxis" || r.PayeeName != "Anush Vehicle") {
			t.Errorf("vehicle not normalised: %+v", r)
		}
	}
}

func TestValidateLoanTypeUPIsRejectsBadRows(t *testing.T) {
	cases := map[string]struct {
		edit  func(map[LoanType]LoanTypeUPIInput)
		field string
	}{
		"only one type": {func(m map[LoanType]LoanTypeUPIInput) {
			only := m[LoanMonthlyInterest]
			for t := range m {
				delete(m, t)
			}
			m[LoanMonthlyInterest] = only
		}, ""},
		"blank vpa":    {func(m map[LoanType]LoanTypeUPIInput) { m[LoanProperty] = LoanTypeUPIInput{PayeeName: "Anush"} }, "PROPERTY.payee_vpa"},
		"no psp": {func(m map[LoanType]LoanTypeUPIInput) {
			m[LoanProperty] = LoanTypeUPIInput{PayeeVPA: "anush", PayeeName: "Anush"}
		}, "PROPERTY.payee_vpa"},
		"digit psp": {func(m map[LoanType]LoanTypeUPIInput) {
			m[LoanProperty] = LoanTypeUPIInput{PayeeVPA: "anush@123", PayeeName: "Anush"}
		}, "PROPERTY.payee_vpa"},
		"space in vpa": {func(m map[LoanType]LoanTypeUPIInput) {
			m[LoanProperty] = LoanTypeUPIInput{PayeeVPA: "an ush@ybl", PayeeName: "Anush"}
		}, "PROPERTY.payee_vpa"},
		"too long vpa": {func(m map[LoanType]LoanTypeUPIInput) {
			m[LoanProperty] = LoanTypeUPIInput{PayeeVPA: strings.Repeat("a", 254) + "@ybl", PayeeName: "Anush"}
		}, "PROPERTY.payee_vpa"},
		"short name": {func(m map[LoanType]LoanTypeUPIInput) {
			m[LoanVehicle] = LoanTypeUPIInput{PayeeVPA: "a.b@ybl", PayeeName: " A "}
		}, "VEHICLE.payee_name"},
		"long name": {func(m map[LoanType]LoanTypeUPIInput) {
			m[LoanVehicle] = LoanTypeUPIInput{PayeeVPA: "a.b@ybl", PayeeName: strings.Repeat("x", 81)}
		}, "VEHICLE.payee_name"},
		"control char name": {func(m map[LoanType]LoanTypeUPIInput) {
			m[LoanVehicle] = LoanTypeUPIInput{PayeeVPA: "a.b@ybl", PayeeName: "Anush\nFinserv"}
		}, "VEHICLE.payee_name"},
		"unknown loan type": {func(m map[LoanType]LoanTypeUPIInput) {
			m["GOLD"] = LoanTypeUPIInput{PayeeVPA: "a.b@ybl", PayeeName: "Gold"}
		}, "GOLD"},
	}
	for name, c := range cases {
		in := fullUPIInput()
		c.edit(in)
		save, _, err := ValidateLoanTypeUPIs(in)
		if c.field == "" {
			if err != nil {
				t.Errorf("%s: want accept, got %v", name, err)
			}
			if name == "only one type" && len(save) != 1 {
				t.Errorf("%s: want 1 row saved, got %d", name, len(save))
			}
			continue
		}
		de, ok := err.(*Error)
		if !ok {
			t.Errorf("%s: want a validation error, got %v", name, err)
			continue
		}
		if de.Fields[c.field] == "" {
			t.Errorf("%s: want field %q flagged, got %v", name, c.field, de.Fields)
		}
	}
}

func TestValidateLoanTypeUPIsRejectsNoneConfigured(t *testing.T) {
	in := map[LoanType]LoanTypeUPIInput{}
	for _, t := range UPILoanTypes {
		in[t] = LoanTypeUPIInput{}
	}
	_, _, err := ValidateLoanTypeUPIs(in)
	if err == nil {
		t.Fatal("want error when no loan type is configured")
	}
}

func TestValidateLoanTypeUPIsAcceptsEightyRuneName(t *testing.T) {
	in := fullUPIInput()
	in[LoanDailyCollection] = LoanTypeUPIInput{PayeeVPA: "a.b@ybl", PayeeName: strings.Repeat("அ", 80)}
	if _, _, err := ValidateLoanTypeUPIs(in); err != nil {
		t.Fatalf("an 80-character (non-ASCII) payee name is valid: %v", err)
	}
}
