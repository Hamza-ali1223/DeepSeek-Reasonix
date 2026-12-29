package tooldelivery

import "testing"

func TestNormalizeAndValidate(t *testing.T) {
	cases := []struct {
		raw   string
		want  Mode
		valid bool
	}{
		{"", Minimal, false},
		{"minimal", Minimal, true},
		{" MINIMAL ", Minimal, true},
		{"full", Full, true},
		{" Full ", Full, true},
		{"unknown", Minimal, false},
		{"balanced", Minimal, false},
		{"delivery", Minimal, false},
	}
	for _, tc := range cases {
		if got := Normalize(tc.raw); got != tc.want {
			t.Errorf("Normalize(%q) = %q, want %q", tc.raw, got, tc.want)
		}
		if got := IsValid(tc.raw); got != tc.valid {
			t.Errorf("IsValid(%q) = %v, want %v", tc.raw, got, tc.valid)
		}
	}
	all := All()
	if len(all) != 2 || all[0] != Minimal || all[1] != Full {
		t.Fatalf("All() = %v, want [minimal full]", all)
	}
	if Mode("").String() != "minimal" || Full.String() != "full" {
		t.Fatalf("String() mismatch: empty=%q full=%q", Mode("").String(), Full.String())
	}
}
