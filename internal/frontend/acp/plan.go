package acp

import (
	"encoding/json"
	"strings"

	"reasonix/internal/safety/evidence"
)

// planEntriesFromTodoArgs maps a todo_write argument payload onto ACP plan
// entries. Phase items (level 0) rank high, sub-steps medium; unknown statuses
// degrade to pending so a malformed item cannot poison the whole update.
func planEntriesFromTodoArgs(rawArgs string) ([]PlanEntry, bool) {
	var p struct {
		Todos []evidence.TodoItem `json:"todos"`
	}
	if json.Unmarshal([]byte(rawArgs), &p) != nil || len(p.Todos) == 0 {
		return nil, false
	}
	return planEntriesFromTodos(p.Todos)
}

func planEntriesFromTodos(todos []evidence.TodoItem) ([]PlanEntry, bool) {
	if len(todos) == 0 {
		return nil, false
	}
	entries := make([]PlanEntry, 0, len(todos))
	for _, t := range todos {
		if strings.TrimSpace(t.Content) == "" {
			continue
		}
		status := t.Status
		switch status {
		case "pending", "in_progress", "completed":
		default:
			status = "pending"
		}
		priority := "medium"
		if t.Level == 0 {
			priority = "high"
		}
		entries = append(entries, PlanEntry{Content: t.Content, Priority: priority, Status: status})
	}
	if len(entries) == 0 {
		return nil, false
	}
	return entries, true
}
