// Formats a finished contract review as plain text for copying or saving.
// Runs in the browser and in Node; never touches the network.

export function formatReport({ review, show, t }) {
  const lines = [show(review.documentType), '', show(review.summary)];
  if (!review.isContract) lines.push('', t('notContract'));
  if (review.recorded) lines.push('', t('recordedNote', { date: review.recorded.split('-').reverse().join('.') }));

  if (review.findings.length > 0) {
    const counts = ['high', 'medium', 'low']
      .map((level) => [level, review.findings.filter((finding) => finding.severity === level).length])
      .filter(([, count]) => count > 0)
      .map(([level, count]) => `${t(level)}: ${count}`);
    lines.push('', counts.join(' · '));
    review.findings.forEach(({ severity, quote, problem, suggestion }, index) => {
      lines.push(
        '',
        `${index + 1}. [${t(severity)}] ${show(quote)}`,
        show(problem),
        `${t('suggestion')}: ${show(suggestion)}`,
      );
    });
  } else if (review.isContract) {
    lines.push('', t('noFindings'));
  }

  if (review.missing.length > 0) {
    lines.push('', t('missing'));
    for (const item of review.missing) lines.push(`- ${show(item)}`);
  }

  lines.push('', t('disclaimer'));
  return lines.join('\n');
}
