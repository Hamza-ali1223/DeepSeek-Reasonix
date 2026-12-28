package htmlspec

type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

func (e *Error) Is(target error) bool {
	other, ok := target.(*Error)
	return ok && other.Code == e.Code
}

var (
	ErrSchemaInvalid    = &Error{Code: "html.schema_invalid", Message: "invalid render_html arguments"}
	ErrEmptyHTML        = &Error{Code: "html.empty", Message: "html must not be empty"}
	ErrTooLarge         = &Error{Code: "html.too_large", Message: "html exceeds 256 KiB limit"}
	ErrInvalidThemeMode = &Error{Code: "html.invalid_theme_mode", Message: "theme_mode must be auto or standalone"}
	ErrInputTooLarge    = &Error{Code: "html.input_too_large", Message: "html input payload exceeds 16 KiB limit"}
	ErrExpired          = &Error{Code: "html.expired", Message: "html canvas is no longer active"}
)
