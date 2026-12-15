package i18n

// AskOriginMessages holds source-attribution strings for MCP and extension ask prompts.
type AskOriginMessages struct {
	AnswerNeededFromFmt      string // notification text for a pending MCP elicitation, with the server
	AnswerNeededFromExtFmt   string // notification text for a pending plugin ask, with plugin id
	AskURLSourceFmt          string
	AskURLExtensionSourceFmt string
	AskMCPSourceFmt          string
	AskExtensionSourceFmt    string
}
