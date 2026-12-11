package wowrouter

import (
	"bufio"
	"encoding/json"
	"io"
	"strings"
)

// Stream yields JSON objects from a text/event-stream body and stops at [DONE].
type Stream struct {
	Meta   ResponseMeta
	body   io.ReadCloser
	reader *bufio.Reader
}

// Recv returns the next JSON event. io.EOF marks the end of the stream.
func (s *Stream) Recv() (json.RawMessage, error) {
	for {
		event, data, err := s.nextEvent()
		if err != nil {
			return nil, err
		}
		_ = event
		if data == "[DONE]" {
			return nil, io.EOF
		}
		if strings.TrimSpace(data) == "" {
			continue
		}
		return json.RawMessage(data), nil
	}
}

// Close releases the response body.
func (s *Stream) Close() error {
	if s == nil || s.body == nil {
		return nil
	}
	err := s.body.Close()
	s.body = nil
	return err
}

func (s *Stream) nextEvent() (event string, data string, err error) {
	var dataLines []string
	for {
		line, readErr := s.reader.ReadString('\n')
		if len(line) > 0 {
			line = strings.TrimRight(line, "\r\n")
			if line == "" {
				if len(dataLines) > 0 || event != "" {
					return event, strings.Join(dataLines, "\n"), nil
				}
				continue
			}
			if strings.HasPrefix(line, ":") {
				continue
			}
			field, value, _ := strings.Cut(line, ":")
			value = strings.TrimPrefix(value, " ")
			switch field {
			case "event":
				event = value
			case "data":
				dataLines = append(dataLines, value)
			}
		}
		if readErr != nil {
			if readErr == io.EOF && len(dataLines) > 0 {
				return event, strings.Join(dataLines, "\n"), nil
			}
			return "", "", readErr
		}
	}
}
