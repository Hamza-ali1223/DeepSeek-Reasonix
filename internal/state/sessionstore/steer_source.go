package sessionstore

// SteerSource identifies the speaker behind a guidance envelope.
type SteerSource int

const (
	SteerByUser SteerSource = iota
	SteerByHost
	SteerByPeer
)

func MidTurnSteerSource(text string, source SteerSource) string {
	prefix := MidTurnSteerPrefix
	if source != SteerByUser {
		prefix = HostNoticePrefix
	}
	return prefix + "\n" + text
}
