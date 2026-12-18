window.run = ({ text }) => ({
  lines: text.split(/\r?\n/, 4).map(line => line.replace(/[,;\t]/g, '   ').slice(0, 120)),
})
