package works

import (
	"io"
	"mime/multipart"
	"net/textproto"
)

type form struct{ *multipart.Writer }

func newForm(to io.Writer, fields map[string]any) form {
	f := form{multipart.NewWriter(to)}
	for name, value := range fields {
		f.WriteField(name, value.(string))
	}
	return f
}
func (f form) file(text, kind string) {
	part, _ := f.CreatePart(textproto.MIMEHeader{"Content-Disposition": {`form-data; name="file"; filename="file"`}, "Content-Type": {kind}})
	io.WriteString(part, text)
	f.Close()
}
func (f form) kind() string { return f.FormDataContentType() }
