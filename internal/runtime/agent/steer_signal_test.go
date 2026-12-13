package agent

import (
	"testing"
	"time"

	"reasonix/internal/contract/event"
	"reasonix/internal/state/sessionstore"
)

func TestHostMessageStaysHostAuthoredWithoutWakingUserSignal(t *testing.T) {
	var a Agent
	a.svc.sink = event.Discard
	sess := sessionstore.NewSession("sys")
	a.sess.conversation = sess
	a.steer.open()
	defer a.steer.close()
	signal := a.steer.userSignal()
	if !a.SteerHostNotice("child finding") {
		t.Fatal("a running agent refused host guidance")
	}
	select {
	case <-signal:
		t.Fatal("host guidance was attributed to the user")
	default:
	}
	text, entry, ok := a.consumeSteer()
	if !ok {
		t.Fatal("host guidance was not consumed")
	}
	a.landSteer(text, entry)
	got := sess.Snapshot()[1]
	if !got.HostAuthored {
		t.Fatalf("stored host guidance = %+v, want the host attribution", got)
	}
}

func TestSteerSignalClosesOnAdmissionAndStaysClosedWhileQueued(t *testing.T) {
	var a Agent
	a.steer.open()
	defer a.steer.close()
	ch := a.steer.signal()
	select {
	case <-ch:
		t.Fatal("signal closed before guidance was admitted")
	default:
	}
	if !a.Steer("hurry") {
		t.Fatal("a running agent refused guidance")
	}
	select {
	case <-ch:
	case <-time.After(time.Second):
		t.Fatal("signal did not close after guidance was admitted")
	}
	// A waiter that starts after the admission must not block while the entry
	// is still queued for the next model request.
	next := a.steer.signal()
	select {
	case <-next:
	default:
		t.Fatal("a waiter arriving with queued guidance did not wake")
	}
}
