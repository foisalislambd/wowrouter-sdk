// Package wowrouter is the official Go SDK for the WowRouter hosted AI gateway.
//
// The default base URL is https://api.wowrouter.org/v1. New reads WOWROUTER_API_KEY
// when WithAPIKey is not used. Pass a context to every call; cancel it to abort
// an in-flight request. Chat streaming is CreateStream. Video jobs use
// Videos.Create, Videos.Wait, and Videos.Download.
package wowrouter
