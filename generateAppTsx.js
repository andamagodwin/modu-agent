/**
 * Generates a valid React Native App.tsx file that renders
 * the user's prompt text inside a simple centered UI.
 *
 * @param {string} prompt - The user's natural language prompt
 * @returns {string} Valid TypeScript source for App.tsx
 */
function generateAppTsx(prompt) {
  // Escape backticks and backslashes so the string is safe inside a template literal
  const safePrompt = prompt.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$/g, "\\$");

  return `import React from "react";
import { View, Text, Button, StyleSheet, Alert } from "react-native";

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.heading}>MODU Preview</Text>
      <Text style={styles.prompt}>${safePrompt}</Text>
      <View style={styles.buttonWrapper}>
        <Button
          title="Tap Me"
          onPress={() => Alert.alert("MODU", \`You said: ${safePrompt}\`)}
          color="#6C63FF"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#F5F5F5",
    padding: 24,
  },
  heading: {
    fontSize: 28,
    fontWeight: "700",
    marginBottom: 16,
    color: "#333",
  },
  prompt: {
    fontSize: 18,
    textAlign: "center",
    marginBottom: 24,
    color: "#555",
    lineHeight: 26,
  },
  buttonWrapper: {
    minWidth: 180,
  },
});
`;
}

module.exports = { generateAppTsx };
