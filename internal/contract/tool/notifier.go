package tool

import "context"

// Notifier delivers one message to another agent's running turn. false means
// the receiving turn is no longer accepting messages.
type Notifier func(text string) bool

type selfNotifierKey struct{}
type parentNotifierKey struct{}

// WithSelfNotifier stamps ctx with the way a delegated child reaches this
// agent. The runner reads it to give the child its parent channel.
func WithSelfNotifier(ctx context.Context, n Notifier) context.Context {
	if n == nil {
		return ctx
	}
	return context.WithValue(ctx, selfNotifierKey{}, n)
}

func SelfNotifierFrom(ctx context.Context) (Notifier, bool) {
	n, ok := ctx.Value(selfNotifierKey{}).(Notifier)
	return n, ok && n != nil
}

// WithParentNotifier stamps ctx with the way this agent reaches its delegator.
func WithParentNotifier(ctx context.Context, n Notifier) context.Context {
	if n == nil {
		return ctx
	}
	return context.WithValue(ctx, parentNotifierKey{}, n)
}

func ParentNotifierFrom(ctx context.Context) (Notifier, bool) {
	n, ok := ctx.Value(parentNotifierKey{}).(Notifier)
	return n, ok && n != nil
}
