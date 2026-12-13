package jobs

// jobCarriesEvidence identifies model-authored work whose mutations follow the
// collecting turn's evidence contract rather than shell command accounting.
func jobCarriesEvidence(kind string) bool {
	return kind == "task" || kind == "subagent"
}
