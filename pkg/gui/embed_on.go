//go:build embed

package main

import _ "embed"

//go:embed payload.zip
var payloadZip []byte
