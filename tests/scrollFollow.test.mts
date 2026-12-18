import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScrollFollow } from '../website/src/player/scrollFollow.ts'

test('new text and programmatic scroll events never stop automatic following',()=>{
 const follow=new ScrollFollow()
 follow.scrolled(false,false,100)
 assert.equal(follow.following,true)
 follow.scrolled(false,false,1000)
 assert.equal(follow.following,true)
})
test('reading older text stays paused through later content and playback changes',()=>{
 const follow=new ScrollFollow()
 follow.wheel(-120,true,100)
 assert.equal(follow.following,false)
 follow.scrolled(false,false,150)
 follow.scrolled(false,false,5000)
 assert.equal(follow.following,false)
 follow.scrolled(true,false,6000) // content shrinking is not a new user action
 assert.equal(follow.following,false)
})
test('scrolling back to the bottom or choosing latest resumes following',()=>{
 const follow=new ScrollFollow()
 follow.wheel(-120,true,0)
 follow.wheel(120,false,1000)
 follow.scrolled(true,false,1100)
 assert.equal(follow.following,true)
 follow.interact(2000)
 assert.equal(follow.following,false)
 follow.resume()
 follow.scrolled(false,false,2200)
 assert.equal(follow.following,true)
})
test('selecting or opening a message pauses without an automatic jump',()=>{
 const follow=new ScrollFollow()
 follow.interact(100)
 follow.scrolled(true,true,200)
 assert.equal(follow.following,false)
 follow.scrolled(true,false,2000)
 assert.equal(follow.following,false)
 follow.wheel(1,true,2100)
 assert.equal(follow.following,true)
})
