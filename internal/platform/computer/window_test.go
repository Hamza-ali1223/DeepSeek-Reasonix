package computer

import (
	"errors"
	"strings"
	"testing"
)

func TestAmbiguousWindowRefusesAndNamesCandidates(t *testing.T) {
	t.Setenv("REASONIX_CUA_TWO_WINDOWS", "1")
	s := fakeSession(t)

	checkAmbiguous := func(name string, err error) {
		t.Helper()
		if CodeOf(err) != CodeAmbiguousWindow {
			t.Fatalf("%s: code = %q (%v), want %s", name, CodeOf(err), err, CodeAmbiguousWindow)
		}
		msg := err.Error()
		for _, want := range []string{`window 1 "Draft"`, `window 2 "Other"`} {
			if !strings.Contains(msg, want) {
				t.Fatalf("%s: error %q missing candidate %q", name, msg, want)
			}
		}
	}

	_, err := s.Snapshot(t.Context(), "com.example.Notes")
	checkAmbiguous("Snapshot", err)

	_, _, err = s.Screenshot(t.Context(), "com.example.Notes")
	checkAmbiguous("Screenshot", err)

	res, err := s.Act(t.Context(), "com.example.Notes", []Step{{Action: "key", Key: "Enter"}})
	checkAmbiguous("Act", err)
	if res.Done != 0 || res.FailedAt != 0 {
		t.Fatalf("Act on ambiguous target ran steps: %+v", res)
	}

	// Naming the window targets it cleanly without asking.
	if _, err := s.Snapshot(t.Context(), "com.example.Notes", 2); err != nil {
		t.Fatalf("Snapshot with explicit window: %v", err)
	}
	if _, _, err := s.Screenshot(t.Context(), "com.example.Notes", 2); err != nil {
		t.Fatalf("Screenshot with explicit window: %v", err)
	}
	if res, err := s.Act(t.Context(), "com.example.Notes", []Step{{Action: "key", Key: "Enter"}}, 2); err != nil || res.Done != 1 {
		t.Fatalf("Act with explicit window: res=%+v err=%v", res, err)
	}
}

func TestExactWindowDistinguishesNoWindowFromAmbiguousAndCapsCandidates(t *testing.T) {
	app := App{Bundle: "com.example.Notes"}
	if _, err := exactWindow(app, nil); CodeOf(err) != CodeNoWindow {
		t.Fatalf("zero windows: got %v, want CodeNoWindow", err)
	}

	many := App{Bundle: "com.example.Notes"}
	for i := 1; i <= 12; i++ {
		title := ""
		if i == 1 {
			title = "line1\nline2"
		} else if i > 2 {
			title = "Doc"
		}
		many.Windows = append(many.Windows, Window{ID: i, Title: title, Bounds: Rect{Width: 800, Height: 600}})
	}
	_, err := exactWindow(many, nil)
	if CodeOf(err) != CodeAmbiguousWindow {
		t.Fatalf("12 windows: got %v, want %s", err, CodeAmbiguousWindow)
	}
	var f *Failure
	if !errors.As(err, &f) || len(f.Candidates) != 12 {
		t.Fatalf("expected *Failure with 12 candidates, got %T (%v)", err, err)
	}
	many.Windows[0].Title = "mutated"
	if f.Candidates[0].Title == "mutated" {
		t.Fatal("Failure.Candidates aliased app.Windows slice")
	}
	msg := err.Error()
	if strings.Contains(msg, "\n") {
		t.Fatalf("newline escaped into error message: %q", msg)
	}
	if !strings.Contains(msg, `window 2 "(untitled)"`) {
		t.Fatalf("expected untitled marker in %q", msg)
	}
	if !strings.Contains(msg, "; and 2 more") {
		t.Fatalf("expected candidate cap summary in %q", msg)
	}
	if strings.Contains(msg, "window 11 ") {
		t.Fatalf("expected candidates capped at 10 in %q", msg)
	}
}
