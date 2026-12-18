import { z } from 'zod'

// Must run before schema construction. A preload can outlive the document
// that first initialized Zod, including a switch to a stricter CSP.
z.config({ jitless: true })
