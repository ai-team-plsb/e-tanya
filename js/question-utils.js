/**
 * Question utilities: Duplicate detection & MP context
 */

/**
 * Levenshtein distance untuk fuzzy matching
 * @param {string} a 
 * @param {string} b 
 * @returns {number} Jarak edit
 */
function levenshteinDistance(a, b) {
  const aLen = a.length;
  const bLen = b.length;
  if (aLen === 0) return bLen;
  if (bLen === 0) return aLen;

  const matrix = Array(bLen + 1)
    .fill(null)
    .map(() => Array(aLen + 1).fill(0));

  for (let i = 0; i <= aLen; i++) matrix[0][i] = i;
  for (let j = 0; j <= bLen; j++) matrix[j][0] = j;

  for (let j = 1; j <= bLen; j++) {
    for (let i = 1; i <= aLen; i++) {
      const indicator = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[j][i] = Math.min(
        matrix[j][i - 1] + 1,
        matrix[j - 1][i] + 1,
        matrix[j - 1][i - 1] + indicator
      );
    }
  }

  return matrix[bLen][aLen];
}

/**
 * Hitung similarity antara dua string (0-1, di mana 1 = identical)
 * @param {string} str1 
 * @param {string} str2 
 * @returns {number}
 */
function calculateSimilarity(str1, str2) {
  const a = str1.toLowerCase().trim();
  const b = str2.toLowerCase().trim();
  
  if (a === b) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const maxLen = Math.max(a.length, b.length);
  const distance = levenshteinDistance(a, b);
  const similarity = 1 - distance / maxLen;

  return Math.max(0, Math.min(1, similarity));
}

/**
 * Load questions dari data/questions.json
 * @returns {Promise<Object>} Questions data
 */
async function loadQuestions() {
  try {
    const response = await fetch("data/questions.json");
    if (!response.ok) throw new Error("Failed to load questions");
    return await response.json();
  } catch (error) {
    console.error("Could not load questions.json:", error);
    return { meta: {}, questions: [] };
  }
}

/**
 * Detect duplicate questions berdasarkan similarity threshold
 * @param {string} newQuestion - Soalan baru
 * @param {number} threshold - Similarity threshold (0-1, default 0.9 = 90%)
 * @returns {Promise<{isDuplicate: boolean, matchedQuestion?: Object, similarity?: number}>}
 */
async function detectDuplicateQuestion(newQuestion, threshold = 0.9) {
  const data = await loadQuestions();
  const questions = data.questions || [];

  if (questions.length === 0) {
    return { isDuplicate: false };
  }

  // Normalize input
  const normalized = newQuestion.toLowerCase().trim();
  if (normalized.length < 20) {
    return { isDuplicate: false };
  }

  // Compare dengan semua questions
  for (const q of questions) {
    const similarity = calculateSimilarity(newQuestion, q.question);
    if (similarity >= threshold) {
      return {
        isDuplicate: true,
        matchedQuestion: q,
        similarity: Math.round(similarity * 100)
      };
    }
  }

  return { isDuplicate: false };
}

/**
 * Get MP data dari email
 * @param {string} email - MP email
 * @returns {Promise<Object|null>}
 */
async function getMPDataByEmail(email) {
  const data = await loadQuestions();
  const mp = data.meta?.mpList?.find(m => m.email === email.toLowerCase());
  return mp || null;
}

/**
 * Filter radar issues by constituency
 * @param {Array} issues - Radar issues array
 * @param {string} constituency - MP's constituency
 * @returns {Array} Filtered issues
 */
function filterIssuesByConstituency(issues, constituency) {
  if (!constituency || constituency === "—") return issues;
  
  return issues.filter(issue => {
    // Check myArea flag jika constituency cocok
    return issue.myArea === true;
  });
}

/**
 * Save new question ke questions.json (memerlukan backend)
 * @param {string} question 
 * @param {string} type - 'lisan', 'bertulis', dll
 * @param {string} topic 
 * @param {Object} mpData 
 * @returns {Promise<{success: boolean, error?: string}>}
 */
async function saveQuestion(question, type, topic, mpData) {
  // Note: Ini memerlukan backend endpoint untuk menyimpan
  // Frontend hanya bisa save ke localStorage untuk demo
  try {
    const draftKey = `etanya-draft-${Date.now()}`;
    const draft = {
      question,
      type,
      topic,
      mpId: mpData.id,
      mpName: mpData.name,
      constituency: mpData.constituency,
      savedAt: new Date().toISOString()
    };
    localStorage.setItem(draftKey, JSON.stringify(draft));
    return { success: true };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
