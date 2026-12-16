const express = require('express')
const { once } = require('node:events')
const configureMockAI = require('./configure-mock-ai')
const app = express()

// Middleware for JSON parsing
app.use(express.json())

// Middleware to check Bearer token
app.use((req, res, next) => {
  const authHeader = req.headers.authorization
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid authorization header' })
  }
  next()
})

// Helper function to extract user input from message
function extractUserInput (message) {
  const match = message.match(/user input: "([^"]*)"/)
  return match ? match[1] : ''
}

// Generate 5 fake commands that start with user input
function generateTestCommands (userInput) {
  return [
    `${userInput}-test-command-1`,
    `${userInput}-test-command-2`,
    `${userInput}-test-command-3`,
    `${userInput}-test-command-4`,
    `${userInput}-test-command-5`
  ]
}

// Generate a test bookmark based on description
function generateTestBookmark (description) {
  return {
    title: 'Test Server',
    host: 'test.example.com',
    port: 22,
    username: 'testuser',
    type: 'ssh',
    description
  }
}

// Generate a test quick command based on description
function generateTestQuickCommand () {
  return {
    name: 'Test Quick Command',
    commands: [
      { name: 'list', command: 'ls -al', delay: 100 },
      { name: 'disk', command: 'df -h', delay: 200 }
    ],
    inputOnly: false,
    labels: ['test']
  }
}

// Echo the received parts so retry tests can verify the actual HTTP payload.
app.post('/images/chat/completions', (req, res) => {
  const { messages, model, stream } = req.body
  if (model === 'text-only') {
    return res.status(400).json({ error: { message: 'Image input is unsupported' } })
  }
  if (stream && model === 'pending-stream') {
    res.type('text/event-stream').flushHeaders()
    return
  }
  if (stream && model === 'empty-stream') {
    return res.type('text/event-stream').end('data: {"choices":[{"delta":{},"finish_reason":"content_filter"}]}\n\ndata: [DONE]\n\n')
  }
  const content = messages.at(-1).content === 'Follow up'
    ? JSON.stringify(messages.filter(m => m.role !== 'system'))
    : JSON.stringify(messages.filter(m => m.role === 'user').map(m => m.content))
  if (stream) {
    res.type('text/event-stream').end(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`)
  } else {
    res.json({ choices: [{ message: { role: 'assistant', content } }] })
  }
})

// Chat completions endpoint
app.post('/chat/completions', (req, res) => {
  const { messages, stream } = req.body
  const lastMessage = messages[messages.length - 1].content

  if (lastMessage.includes('give me max 5 command suggestions for user input')) {
    const userInput = extractUserInput(lastMessage)
    const mockSuggestions = generateTestCommands(userInput)

    // Command suggestions are always non-streaming
    res.json({
      choices: [{
        message: {
          content: JSON.stringify(mockSuggestions)
        }
      }]
    })
  } else if (lastMessage.includes('Generate the bookmark JSON')) {
    const bookmarkData = generateTestBookmark(lastMessage)
    res.json({
      choices: [{
        message: {
          content: JSON.stringify(bookmarkData, null, 2)
        }
      }]
    })
  } else if (lastMessage.includes('Generate the quick command JSON')) {
    const quickCommand = generateTestQuickCommand()
    res.json({
      choices: [{
        message: {
          content: JSON.stringify(quickCommand, null, 2)
        }
      }]
    })
  } else if (stream) {
    // Handle streaming response
    res.writeHead(200, {
      'Content-Type': 'text/plain',
      'Transfer-Encoding': 'chunked'
    })

    const mockResponse = '# Response to your query\n\n' +
      'Here is a sample response with different markdown elements:\n\n' +
      '## Code Example\n' +
      '```javascript\n' +
      'console.log("Hello World!");\n' +
      '```\n\n' +
      '## List Example\n' +
      '- Item 1\n' +
      '- Item 2\n' +
      '- Item 3\n\n' +
      '## Text Formatting\n' +
      '**Bold text** and *italic text*\n\n' +
      '> This is a blockquote\n\n' +
      '[This is a link](https://example.com)\n\n' +
      // GFM table: react-markdown only does CommonMark on its own, so this
      // only becomes a <table> if remark-gfm is wired up (see ai-output.jsx)
      '## Table Example\n' +
      '| Name | Type | Notes |\n' +
      '| --- | --- | --- |\n' +
      '| alpha | str | first |\n' +
      '| beta | int | second |'

    // Split response into chunks and send as streaming data
    const chunks = mockResponse.split(' ')
    let index = 0

    const sendChunk = () => {
      if (index < chunks.length) {
        const content = chunks[index] + (index < chunks.length - 1 ? ' ' : '')
        const streamData = {
          choices: [{
            delta: {
              content
            }
          }]
        }
        res.write(`data: ${JSON.stringify(streamData)}\n\n`)
        index++
        setTimeout(sendChunk, 50) // Simulate streaming delay
      } else {
        res.write('data: [DONE]\n\n')
        res.end()
      }
    }

    sendChunk()
  } else {
    // Handle non-streaming response
    const mockResponse = '# Response to your query\n\n' +
      'Here is a sample response with different markdown elements:\n\n' +
      '## Code Example\n' +
      '```javascript\n' +
      'console.log("Hello World!");\n' +
      '```\n\n' +
      '## List Example\n' +
      '- Item 1\n' +
      '- Item 2\n' +
      '- Item 3\n\n' +
      '## Text Formatting\n' +
      '**Bold text** and *italic text*\n\n' +
      '> This is a blockquote\n\n' +
      '[This is a link](https://example.com)\n\n' +
      // GFM table: react-markdown only does CommonMark on its own, so this
      // only becomes a <table> if remark-gfm is wired up (see ai-output.jsx)
      '## Table Example\n' +
      '| Name | Type | Notes |\n' +
      '| --- | --- | --- |\n' +
      '| alpha | str | first |\n' +
      '| beta | int | second |'

    res.json({
      choices: [{
        message: {
          content: mockResponse
        }
      }]
    })
  }
})

// Bind port zero and wait for the actual listener instead of sleeping while
// another Node process starts. Pending streaming responses must also close.
module.exports = function useMockAI (test) {
  let server
  test.beforeEach(async () => {
    server = app.listen(0, '127.0.0.1')
    await once(server, 'listening')
  })
  test.afterEach(() => {
    server?.close()
    server?.closeAllConnections()
  })
  return {
    get url () {
      return `http://127.0.0.1:${server.address().port}`
    },
    configure (page, overrides) {
      return page.evaluate(configureMockAI, { baseURLAI: this.url, ...overrides })
    }
  }
}
