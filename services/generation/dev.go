//go:build dev

package main

import "os"

// Integration tests point both gateways at a local stand-in. Never part of a release build.
func init() {
	storageOrigin = os.Getenv("GENERATION_DEV_ORIGIN") // devStorage
	for name, r := range routes {
		r.origin = os.Getenv("GENERATION_DEV_ORIGIN")
		routes[name] = r
	}
}
