use windows::{
    core::{Result, HSTRING},
    Media::SpeechSynthesis::SpeechSynthesizer,
    Storage::Streams::DataReader,
};

fn synthesize(text: &str, index: usize) -> Result<Vec<u8>> {
    let voices: Vec<_> = SpeechSynthesizer::AllVoices()?
        .into_iter()
        .filter(|voice| {
            voice
                .Language()
                .is_ok_and(|lang| lang.to_string().starts_with("zh-"))
        })
        .collect();
    if voices.is_empty() {
        return Ok(Vec::new());
    }
    let synth = SpeechSynthesizer::new()?;
    synth.SetVoice(&voices[index % voices.len()])?;
    let stream = synth
        .SynthesizeTextToStreamAsync(&HSTRING::from(text))?
        .get()?;
    let size = stream.Size()?;
    if !(45..=4_000_000).contains(&size) {
        return Ok(Vec::new());
    }
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let count = reader.LoadAsync(size as u32)?.get()?;
    if u64::from(count) != size {
        return Ok(Vec::new());
    }
    let mut bytes = vec![0; size as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

#[tauri::command]
pub async fn local_speech(
    text: String,
    index: usize,
) -> std::result::Result<tauri::ipc::Response, String> {
    if text.trim().is_empty() || text.chars().count() > 160 {
        return Err("请使用简短的提示语".into());
    }
    tauri::async_runtime::spawn_blocking(move || synthesize(&text, index))
        .await
        .ok()
        .and_then(|result| result.ok())
        .filter(|bytes| bytes.starts_with(b"RIFF"))
        .map(tauri::ipc::Response::new)
        .ok_or_else(|| "请检查 Windows 中文语音包".into())
}

#[cfg(test)]
mod tests {
    #[test]
    #[ignore = "requires Windows Chinese voice pack"]
    fn installed_chinese_speech_produces_audio() {
        for i in 0..3 {
            let bytes = super::synthesize("小林，准备好继续了吗？", i).unwrap();
            assert!(bytes.starts_with(b"RIFF"));
            assert_eq!(&bytes[8..12], b"WAVE");
            assert!(bytes.len() > 10000 && bytes[512..].iter().any(|b| *b > 16));
            println!("voice {i}: {} bytes", bytes.len());
        }
    }
}
