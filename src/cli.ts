if (process.argv[2] === 'review') {
  const { reviewCommand } = await import('./review/cli')
  try {
    await reviewCommand(process.argv.slice(3))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
} else {
  await import('../skills/guitar-fingering-optimizer/scripts/cli')
}
export {}
